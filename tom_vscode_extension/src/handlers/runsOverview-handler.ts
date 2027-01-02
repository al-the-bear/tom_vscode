/**
 * @TOM › RUNS (`tomAi.runsOverview`, vscimpb123) and the remote control's Start Page (the idea remote_control,
 * part-start; Decisions DP-part-start-1: the same page serves both): every process run of every window on this
 * machine, grouped by window — run name, subject, process › position and a state badge with what it waits for — with
 * what waits for the user in each window (utils/startPageModel.ts: "5, 2 new"), the machine's summary line, the folded
 * section "Quests without a window", a Resume button on a paused or interrupted run and what a run is doing (its
 * activity: a tooltip at the desk, an unfolded block on the phone).
 *
 * The runs come from the window-state files (`_ai/local/<window>.window-state.json`), where every window writes its
 * runs with its heartbeat and soon after a change (handlers/windowActivity-handler.ts; the states:
 * src/utils/runActivity.ts). A page refreshes when a state file, an open ask (`interactions/`), a todo file or the
 * Needs attention store changes (500 ms debounce) and once per heartbeat interval, so a gone window ages out. A window
 * without a heartbeat for 90 s is shown as gone, and left out 10 minutes after its last one.
 *
 * {@link RunsOverviewSession} is the page's session on a page host (utils/pageHost.ts): the view provider wraps it in
 * the webview page host; the Remote Bridge runs it for a remote page (panel `runsOverview`, scope `machine`, the
 * Start Page `GET /`). At the desk: a click on a run of this window selects it; on another window's run its details
 * open in place; a state chip opens the run (its window to the front, handlers/runOpen.ts); the eye hides a run of
 * this window. On the remote (`remote: true`): no window is "this window", taps become navigation (a tile opens the
 * window's tabs, a chip the tab its state points at), the desk-only messages answer "only at the desk", Lift silence
 * asks for a confirmation, and Resume goes to the owning window as a run-control request with a reply.
 */

import { attachReloadBanner, handleReloadBannerMessage } from './reloadRound-handler';
import { isReleaseRun } from '../utils/processRuns';
import { currentBuildStatus } from '../services/buildStatusService';
import { buildLabel, type BuildStatus } from '../utils/buildStamp';
import { interactionsFolder, listWindowInteractions, postWindowRequest, readRequestReply, untakenRequestCount } from '../services/windowRequests';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { registerGatedWebviewViewProvider } from './webviewViewGate';

import { reportException } from './handler_shared.js';
import { getLocalFolder, loadAllWindowStates } from '../services/windowState';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { readWorkspaceSilence, silenceBanner } from '../services/workspaceSilence';
import {
    LIFT_SILENCE_COMMAND, liveSilenceCommandPorts, otherControlWindows, requestTargetOf, runSilenceCommand, type SilenceCommandPorts,
} from './queueControlHost';
import { HEARTBEAT_INTERVAL_MS, HEARTBEAT_STALE_MS, vscodeVariantOf } from '../utils/windowHeartbeat';
import { runsOverviewWindows, type RunsOverviewWindow } from '../utils/runActivity';
import { frontableWindows, handleBringToFrontMessage } from './windowFront';
import { openRunFromView } from './runOpen';
import { liveRunOpenDeps } from './runOpenLive';
import { handleWorkTypeMessage, workTypeLinesFor } from './workTypeLineHost';
import { createWebviewPageHost } from './webviewPageHost';
import { registerRemotePage, setRemoteStartPage, type RemotePageContext } from './remoteBridge-handler';
import { buildStartPageModel, type StartPageModel } from '../utils/startPageModel';
import { machineUrl, runStateUrl, tabUrl } from '../utils/remoteNav';
import { WsPaths } from '../utils/workspacePaths';
import type { PageHost, PagePickItem } from '../utils/pageHost';

export const RUNS_OVERVIEW_VIEW_ID = 'tomAi.runsOverview';
/** The page's panel id (its folder under `media/`), also its remote panel. */
export const RUNS_OVERVIEW_PANEL = 'runsOverview';

/** What Lift silence's confirmation says on the phone (Decisions DP-part-start-4). */
export const LIFT_SILENCE_CONFIRM = {
    title: 'Lift the silence?',
    text: 'The runs the silence paused resume in every window; a run you paused yourself stays paused.',
    confirmLabel: 'Lift silence',
};

/** The messages the remote page may send (the section's allow-list); `openRun` and the desk-only ones are navigation. */
export const RUNS_OVERVIEW_REMOTE_MESSAGES: readonly string[] = ['ready', 'goToQuest', 'silence', 'liftSilence', 'resumeRun', 'runDetail', 'reloadBannerAction'];
/** The messages that only work at the desk: answered "only at the desk" on the remote. */
export const RUNS_OVERVIEW_DESK_ONLY: readonly string[] = ['reloadWindow', 'selectRun', 'toggleRunHidden', 'pickWorkType', 'setWorkType', 'bringToFront'];

/** This window's id, as the window-state file names it (extension.ts). */
function thisWindowId(): string {
    return `${vscode.env.sessionId.substring(0, 8)}_${vscode.env.machineId.substring(0, 8)}`;
}

/** What the view shows now; `remote`: no window is "this window" (the Start Page). */
export function currentRunsOverview(nowMs = Date.now(), remote = false): RunsOverviewWindow[] {
    return runsOverviewWindows(loadAllWindowStates(), {
        nowMs,
        ...(remote ? {} : { thisWindowId: thisWindowId() }),
        thisHost: os.hostname(),
        thisMachine: vscode.env.machineId.substring(0, 8),
        staleMs: HEARTBEAT_STALE_MS,
    });
}

/** The Start Page's model over the live stores (the asks, the todo files, the suggestions, the attention store). */
export function liveStartPageModel(windows: readonly RunsOverviewWindow[], remote: boolean): StartPageModel {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { listQuestIds } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { readDecisionTodos, qaNewCounts } = require('../services/qaPageData') as typeof import('../services/qaPageData');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { listSuggestedTodos } = require('../managers/suggestedTodoStore') as typeof import('../managers/suggestedTodoStore');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { listAttentionItems, isNewAttention, readAttentionSeen } = require('../services/attentionStore') as typeof import('../services/attentionStore');
    const safe = <T>(fn: () => T, fallback: T): T => { try { return fn(); } catch { return fallback; } };
    const quests = safe(() => listQuestIds(), [] as string[]);
    const asks = safe(() => listWindowInteractions().map((w) => ({ windowId: w.windowId, count: w.interactions.length })), [] as Array<{ windowId: string; count: number }>);
    const perQuest: Record<string, { decisions: number; suggested: number; newQuestions?: number; newDecisions?: number }> = {};
    for (const d of safe(() => readDecisionTodos(quests), [])) { (perQuest[d.quest] ??= { decisions: 0, suggested: 0 }).decisions += 1; }
    for (const s of safe(() => listSuggestedTodos(quests, 'open'), [])) { (perQuest[s.quest] ??= { decisions: 0, suggested: 0 }).suggested += 1; }
    // The new part (the Q&A editor's read markers), for the quests where something waits.
    const asking = new Set(windows.filter((w) => asks.some((a) => a.windowId === w.windowId && a.count > 0)).map((w) => w.quest));
    for (const quest of new Set([...Object.keys(perQuest), ...asking])) {
        if (!quest || quest === 'default') { continue; }
        const n = safe(() => qaNewCounts([quest]), undefined);
        if (n) { perQuest[quest] = { ...(perQuest[quest] ?? { decisions: 0, suggested: 0 }), newQuestions: n.questions, newDecisions: n.decisions }; }
    }
    const attention = safe(() => {
        const seen = readAttentionSeen();
        const items = listAttentionItems();
        return { total: items.length, new: items.filter((e) => isNewAttention(e.item, seen)).length };
    }, { total: 0, new: 0 });
    // The unread notifications: the rows of USER NOTIFICATIONS no notifications page in front has shown (the read marker).
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const notificationsUnread = safe(() => (require('./userNotifications-handler') as typeof import('./userNotifications-handler')).currentUnreadCount(), undefined);
    const ownVariant = vscodeVariantOf(vscode.env.uriScheme);
    return buildStartPageModel({ windows, asks, perQuest, quests, attention, ...(notificationsUnread !== undefined ? { notificationsUnread } : {}), ...(ownVariant ? { ownVariant } : {}), remote });
}

/** Watch what the page shows (state files, open asks, todo files, the attention store, the notification log); `onChange` debounced 500 ms. */
function watchStartPageSources(onChange: () => void): { dispose(): void } {
    let timer: NodeJS.Timeout | undefined;
    const fire = (): void => {
        if (timer) { clearTimeout(timer); }
        timer = setTimeout(() => { timer = undefined; onChange(); }, 500);
    };
    const watchers: fs.FSWatcher[] = [];
    const watch = (folder: string | undefined, filter: (name: string) => boolean, recursive = false): void => {
        if (!folder || !fs.existsSync(folder)) { return; }
        try {
            const w = fs.watch(folder, { recursive }, (_e, name) => { if (!name || filter(name.toString())) { fire(); } });
            w.on('error', () => { /* folder gone */ });
            watchers.push(w);
        } catch { /* not watchable: the heartbeat timer still refreshes */ }
    };
    watch(getLocalFolder(), (n) => n.endsWith('.window-state.json'));
    watch(interactionsFolder(), (n) => n.endsWith('.json'));
    watch(WsPaths.ai('quests'), (n) => n.endsWith('.todo.yaml'), true);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    try { watch((require('../services/attentionStore') as typeof import('../services/attentionStore')).attentionRoot(), () => true, true); } catch { /* no store */ }
    // The notification log, the dismissed set and the read marker (the unread notifications of the summary line).
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    try { const log = (require('../services/notificationLog') as typeof import('../services/notificationLog')).notificationLogFile(); if (log) { watch(path.dirname(log), () => true); } } catch { /* no log */ }
    return { dispose: () => { if (timer) { clearTimeout(timer); } for (const w of watchers) { w.close(); } } };
}

/** RUNS' reload line: the running and the installed build when a newer one is installed, else null. */
export function reloadLine(status: BuildStatus | undefined): { running: string; installed: string } | null {
    return status?.reloadNeeded ? { running: buildLabel(status.running), installed: buildLabel(status.installed) } : null;
}

/** How a Resume went. */
export interface ResumeOutcome { ok: boolean; text: string }

/** What a session reads and does outside the page (injected for the tests). */
export interface RunsOverviewEnv {
    windows(remote: boolean): RunsOverviewWindow[];
    startPage(windows: readonly RunsOverviewWindow[], remote: boolean): StartPageModel;
    frontable(): Set<string>;
    silence(): string;
    reload(): { running: string; installed: string } | null;
    untaken(windowId: string, quest: string): number;
    workTypeLines(runs: string[]): Record<string, unknown>;
    liftSilence(): Promise<void>;
    /**
     * @T: Silence the Workspace's questions (queueControlHost `runSilenceCommand`) asked through `ports`: the page
     * host's picker, so the phone asks them on the phone. Answers what happened.
     */
    silenceCommand(ports: Pick<SilenceCommandPorts, 'pick' | 'info'>): Promise<'silenced' | 'cancelled' | 'lifted' | 'kept'>;
    /** Resume run `run` of window `windowId`; `ref` the message's seq. Undefined: the outcome reaches the page another way. */
    resume(windowId: string, run: string, ref: number): Promise<ResumeOutcome | undefined>;
    /** The desk-only messages (undefined on the remote). */
    deskMessage?(msg: RunsOverviewMessage, repost: () => void): Promise<boolean>;
}

/** A message of the page. */
export interface RunsOverviewMessage {
    type?: string;
    windowId?: string;
    run?: string;
    state?: string;
    quest?: string;
    hidden?: boolean;
    category?: string;
    [key: string]: unknown;
}

/** What a Go to quest row picks: a window of the quest, or a quest without an open window. */
export type GoToQuestTarget =
    | { kind: 'window'; windowId: string; quest: string; isThisWindow: boolean; reachable: boolean }
    | { kind: 'quest'; quest: string };

/** A window's runs as a short badge line: `2 running · 1 waiting for user`, or `no runs`. */
export function runStatesLine(runs: ReadonlyArray<{ state?: string }>): string {
    const counts = new Map<string, number>();
    for (const r of runs) { const st = r.state || 'idle'; counts.set(st, (counts.get(st) ?? 0) + 1); }
    return counts.size ? [...counts].map(([st, n]) => `${n} ${st}`).join(' · ') : 'no runs';
}

/**
 * The rows of Go to quest (phonenav1): every open window's quest first, with its runs' states, then a separator and
 * the quests without an open window, marked as such. Gone windows are left out (their quests are in the second part
 * when the model lists them there).
 */
export function goToQuestItems(model: StartPageModel): Array<PagePickItem<GoToQuestTarget>> {
    const open = model.windows.filter((w) => w.alive).map((w): PagePickItem<GoToQuestTarget> => ({
        label: w.quest || w.workspace || w.windowId,
        description: runStatesLine(w.runs ?? []),
        detail: w.isThisWindow ? 'this window' : w.reachable === false ? (w.unreachable || 'not reachable from here') : w.workspace,
        value: { kind: 'window', windowId: w.windowId, quest: w.quest || w.workspace || w.windowId, isThisWindow: w.isThisWindow, reachable: w.reachable !== false },
    }));
    const without = model.quests.map((q): PagePickItem<GoToQuestTarget> => ({
        label: q.quest, description: 'no open window', value: { kind: 'quest', quest: q.quest },
    }));
    return [...open, ...(without.length ? [{ label: 'Quests without a window', separator: true }, ...without] : [])];
}

/** The RUNS page's session on a page host (see the module comment). */
export class RunsOverviewSession {
    readonly remote: boolean;
    private readonly openDetails = new Set<string>();

    constructor(private readonly host: PageHost, private readonly env: RunsOverviewEnv) {
        this.remote = host.origin.kind === 'remote';
    }

    /** Post the windows and their runs with the Start Page's counts. */
    post(): void {
        try {
            const frontable = this.remote ? new Set<string>() : this.env.frontable();
            const windows = this.env.windows(this.remote);
            const model = this.env.startPage(windows, this.remote);
            const own = windows.find((w) => w.isThisWindow);
            void this.host.post({
                type: 'runs',
                remote: this.remote,
                workTypeLines: own && !this.remote ? this.env.workTypeLines((own.runs ?? []).map((r) => r.run)) : {},
                // `untaken`: requests from other windows waiting for it longer than 2 minutes (vscimpb214).
                windows: model.windows.map((w) => ({
                    ...w,
                    canFront: frontable.has(w.windowId),
                    untaken: this.env.untaken(w.windowId, w.quest),
                    ...(this.remote && w.reachable ? { url: tabUrl(w.windowId, 'qaPanel') } : {}),
                })),
                machine: model.machine,
                quests: model.quests.map((q) => ({ ...q, qaUrl: machineUrl('qaPanel', { quest: q.quest }), todosUrl: machineUrl('questTodoPanel', { quest: q.quest }) })),
                openDetails: [...this.openDetails],
                silence: this.env.silence(),
                // This window runs an older build than the one installed (as tomAi_getWorkspaceInfo's build.reloadNeeded).
                reload: this.remote ? null : this.env.reload(),
            });
        } catch (error) {
            reportException('runsOverview.post', error);
        }
    }

    /** A message of the page; `ref` its frame's seq on the remote. */
    async onMessage(msg: RunsOverviewMessage, ref = 0): Promise<void> {
        try {
            // The reload round's banner (reloadready1): Cancel and Cancel here on the phone too; Reload Window at the desk.
            if (msg.type === 'reloadBannerAction') {
                if (this.remote && (msg as { action?: unknown }).action === 'reload') { this.host.notify('warning', 'only at the desk'); return; }
                handleReloadBannerMessage(msg);
                return;
            }
            switch (msg.type) {
                case 'ready':
                    this.post();
                    return;
                case 'goToQuest': {
                    // Go to quest (phonenav1): the quests in the page host's picker; a window reached as a click on it reaches it.
                    const model = this.env.startPage(this.env.windows(this.remote), this.remote);
                    const picked = (await this.host.pick({ title: 'Go to quest', placeholder: 'Type to filter the quests', items: goToQuestItems(model), matchOnDescription: true }))?.value;
                    if (!picked) { return; }
                    if (picked.kind === 'quest') {
                        void this.host.post({ type: 'showQuest', quest: picked.quest });
                        this.host.notify('info', this.remote
                            ? `No window of quest ${picked.quest} is open: its Q&A and Todos are in the list; a window is opened at the desk.`
                            : `No window of quest ${picked.quest} is open.`);
                        return;
                    }
                    if (this.remote) {
                        // The tile's own link: its tabs.
                        if (!picked.reachable) { this.host.notify('warning', `The window of ${picked.quest} cannot be reached from here.`); return; }
                        void this.host.post({ type: 'navigate', url: tabUrl(picked.windowId, 'qaPanel') });
                        return;
                    }
                    // At the desk: that window to the front, as its icon does; this window's tile shown.
                    if (picked.isThisWindow) { void this.host.post({ type: 'showWindow', windowId: picked.windowId }); return; }
                    await this.env.deskMessage?.({ type: 'bringToFront', windowId: picked.windowId }, () => this.post());
                    return;
                }
                case 'silence': {
                    // The page's Silence button (silencecmd2), desk and remote: the command's three questions through
                    // the page host's picker; Escape at any of them changes nothing.
                    await this.env.silenceCommand({
                        pick: async (title, placeholder, rows) => (await this.host.pick({ title, placeholder, items: rows }))?.value,
                        info: (text) => this.host.notify('info', text),
                    });
                    this.post();
                    return;
                }
                case 'liftSilence':
                    // On the phone after a confirmation (Decisions DP-part-start-4); at the desk the banner's button acts.
                    if (this.remote && !(await this.host.confirm(LIFT_SILENCE_CONFIRM))) { return; }
                    await this.env.liftSilence();
                    this.post();
                    return;
                case 'resumeRun': {
                    if (typeof msg.windowId !== 'string' || typeof msg.run !== 'string') { return; }
                    const outcome = await this.env.resume(msg.windowId, msg.run, ref);
                    if (outcome) { this.host.notify(outcome.ok ? 'info' : 'warning', outcome.text); }
                    this.post();
                    return;
                }
                case 'runDetail': {
                    // A run's detail unfolded (or folded) on the phone: kept per session, so a refresh keeps it.
                    if (typeof msg.windowId !== 'string' || typeof msg.run !== 'string') { return; }
                    const key = `${msg.windowId} ${msg.run}`;
                    if (this.openDetails.has(key)) { this.openDetails.delete(key); } else { this.openDetails.add(key); }
                    return;
                }
                default:
                    if (this.remote) {
                        // The bridge answers these before they reach a session; a direct call says the same.
                        if (RUNS_OVERVIEW_DESK_ONLY.includes(String(msg.type))) { this.host.notify('warning', 'only at the desk'); }
                        return;
                    }
                    await this.env.deskMessage?.(msg, () => this.post());
            }
        } catch (error) {
            reportException('runsOverview.onMessage', error, { type: msg?.type });
        }
    }
}

/** Wait for a window request's reply (30 s): its outcome, or "not taken". */
async function awaitReply(handle: ReturnType<typeof postWindowRequest>, timeoutMs = 30_000): Promise<ResumeOutcome> {
    if (!handle) { return { ok: false, text: 'the request could not be written' }; }
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
        const reply = readRequestReply(handle);
        if (reply) { return reply.ok ? { ok: true, text: reply.detail ? `Resumed: ${reply.detail}` : 'Resumed.' } : { ok: false, text: reply.error ?? 'refused' }; }
        await new Promise((r) => setTimeout(r, 500));
    }
    return { ok: false, text: 'not taken: the window may be busy or closed' };
}

/** Resume a run here (this window's queue). */
function resumeHere(run: string, why: string): ResumeOutcome {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const queue = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager');
    queue.PromptQueueManager.instance.setRunAutoSend(run, true, why);
    return { ok: true, text: `Run ${run} resumed.` };
}

/** The live environment; `remote` carries the bridge's context (its `act` turns the reply into a `result` frame). */
export function liveRunsOverviewEnv(remote?: RemotePageContext): RunsOverviewEnv {
    const own = remote?.ownWindowId ?? thisWindowId();
    return {
        windows: (isRemote) => currentRunsOverview(Date.now(), isRemote),
        startPage: (windows, isRemote) => liveStartPageModel(windows, isRemote),
        frontable: () => new Set(frontableWindows()),
        silence: () => { const s = readWorkspaceSilence(); return s ? silenceBanner(s) : ''; },
        reload: () => reloadLine(currentBuildStatus()),
        untaken: (windowId, quest) => untakenRequestCount(windowId, quest),
        workTypeLines: (runs) => workTypeLinesFor(runs),
        liftSilence: async () => { await vscode.commands.executeCommand(LIFT_SILENCE_COMMAND); },
        silenceCommand: (ports) => runSilenceCommand({ ...liveSilenceCommandPorts(own), ...ports }),
        async resume(windowId, run, ref) {
            if (windowId === own) { return resumeHere(run, remote ? 'the remote Start Page\'s Resume' : 'RUNS\' Resume'); }
            const request = { type: 'controlRun' as const, action: 'resume' as const, run, by: `${WsPaths.getWorkspaceQuestId() ?? 'default'}/RUNS` };
            if (remote) {
                // The bridge sends it with a reply and turns the reply into the page's `result` frame.
                await remote.act(ref, windowId, request);
                return undefined;
            }
            return awaitReply(postWindowRequest(requestTargetOf(windowId, otherControlWindows(own)), request, { reply: true }));
        },
        ...(remote ? {} : { deskMessage }),
    };
}

/** The desk's own messages: reload, the work-type lines, a window to the front, a chip, the eye, selecting a run. */
async function deskMessage(msg: RunsOverviewMessage, repost: () => void): Promise<boolean> {
    if (msg.type === 'reloadWindow') { await vscode.commands.executeCommand('workbench.action.reloadWindow'); return true; }
    // A run's work-type line (05_cex3): the level, then the value.
    if (await handleWorkTypeMessage(msg, repost)) { return true; }
    // A window's icon: that window to the front (vscimpb172).
    if (await handleBringToFrontMessage(msg)) { return true; }
    // A run's state chip (vscimpb209): its window to the front, the run selected there, its question or queue shown.
    if (msg.type === 'openRun' && typeof msg.windowId === 'string' && typeof msg.run === 'string') {
        await openRunFromView({ windowId: msg.windowId, run: msg.run, state: String(msg.state ?? ''), quest: typeof msg.quest === 'string' ? msg.quest : undefined }, liveRunOpenDeps());
        repost();
        return true;
    }
    // The eye on a run of this window (02_cex1): hide or show it; a release lane is never hidden.
    if (msg.type === 'toggleRunHidden' && typeof msg.run === 'string') {
        if (isReleaseRun(msg.run)) { return true; }
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const queue = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager');
        queue.PromptQueueManager.instance.setRunQueueSettings(msg.run, { hidden: msg.hidden === true });
        repost();
        return true;
    }
    if (msg.type === 'selectRun' && msg.windowId === thisWindowId() && typeof msg.run === 'string') {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const store = require('../managers/processStateStore') as typeof import('../managers/processStateStore');
        const result = store.ProcessStateStore.instance?.selectRun(msg.run);
        if (result && !result.ok) { void vscode.window.showWarningMessage(`RUNS: ${result.error}`); }
        repost();
        return true;
    }
    return false;
}

class RunsOverviewViewProvider implements vscode.WebviewViewProvider {
    private session?: RunsOverviewSession;
    private sources?: { dispose(): void };
    private timer?: ReturnType<typeof setInterval>;

    constructor(private readonly extensionUri: vscode.Uri) {}

    resolveWebviewView(view: vscode.WebviewView): void {
        view.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(this.extensionUri, 'media'),
                vscode.Uri.joinPath(this.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist'),
            ],
        };
        const codiconsUri = view.webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'));
        view.webview.html = loadWebviewHtml(view.webview, RUNS_OVERVIEW_PANEL, { init: { codiconsUri: codiconsUri.toString() } });
        // The webview page host posts only while the view is shown (a hidden view is posted to when shown again).
        const host = createWebviewPageHost({ webview: { postMessage: (m: unknown) => (view.visible ? view.webview.postMessage(m) : Promise.resolve(false)) } as vscode.Webview });
        this.session = new RunsOverviewSession(host, liveRunsOverviewEnv());
        view.webview.onDidReceiveMessage((msg) => { void this.session?.onMessage(msg as RunsOverviewMessage); });
        // The reload round's banner (reloadready1): drawn by media/shared/reloadBanner.js.
        const reloadBanner = attachReloadBanner((m) => host.post(m as never));
        view.onDidDispose(() => reloadBanner.dispose());
        this.sources = watchStartPageSources(() => this.session?.post());
        if (view.visible) { this.startTimer(); }
        view.onDidChangeVisibility(() => {
            if (view.visible) { this.session?.post(); this.startTimer(); } else { this.stopTimer(); }
        });
        view.onDidDispose(() => {
            this.session = undefined;
            this.sources?.dispose();
            this.sources = undefined;
            this.stopTimer();
        });
    }

    /** Once per heartbeat interval while shown: windows age into gone and out of the view. */
    private startTimer(): void {
        this.stopTimer();
        this.timer = setInterval(() => this.session?.post(), HEARTBEAT_INTERVAL_MS);
    }

    private stopTimer(): void {
        if (this.timer) { clearInterval(this.timer); this.timer = undefined; }
    }
}

/** The remote page's registration: the Start Page (`GET /`), panel `runsOverview`, scope `machine`. */
export function registerRunsOverviewRemote(context: vscode.ExtensionContext): void {
    const deskOnly = Object.fromEntries(RUNS_OVERVIEW_DESK_ONLY.map((t) => [t, () => undefined]));
    context.subscriptions.push(registerRemotePage({
        panelId: RUNS_OVERVIEW_PANEL,
        scope: 'machine',
        messages: RUNS_OVERVIEW_REMOTE_MESSAGES,
        navigate: {
            ...deskOnly,
            // A state chip: the tab its state points at; no openRun window request, nothing moves at the desk.
            openRun: (m) => (typeof m.windowId === 'string' && typeof m.run === 'string' ? runStateUrl(m.windowId, m.run, typeof m.state === 'string' ? m.state : undefined) : undefined),
        },
        compose: () => ({ init: { codiconsUri: '/vendor/codicon.css' } }),
        createSession(host, ctx) {
            const session = new RunsOverviewSession(host, liveRunsOverviewEnv(ctx));
            const sources = watchStartPageSources(() => session.post());
            const timer = setInterval(() => session.post(), HEARTBEAT_INTERVAL_MS);
            // The phone's start page shows the reload round's banner too (reloadready1).
            const reloadBanner = attachReloadBanner((m) => host.post(m as never));
            return {
                onMessage: (message, ref) => session.onMessage(message as RunsOverviewMessage, ref),
                dispose: () => { sources.dispose(); clearInterval(timer); reloadBanner.dispose(); },
            };
        },
    }));
    setRemoteStartPage(RUNS_OVERVIEW_PANEL);
    context.subscriptions.push({ dispose: () => setRemoteStartPage(undefined) });
}

/** Register the RUNS view of @TOM and its remote page. */
export function registerRunsOverviewView(context: vscode.ExtensionContext): void {
    const provider = new RunsOverviewViewProvider(context.extensionUri);
    context.subscriptions.push(registerGatedWebviewViewProvider(RUNS_OVERVIEW_VIEW_ID, provider, { webviewOptions: { retainContextWhenHidden: true } }));
    registerRunsOverviewRemote(context);
}
