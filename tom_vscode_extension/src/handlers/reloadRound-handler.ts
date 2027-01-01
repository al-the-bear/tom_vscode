/**
 * The reload round in this window (reloadready1; the model: services/reloadRound.ts, the queue's side:
 * PromptQueueManager `startReloadRound` / `parkForReload` / `cancelReloadRound`).
 *
 * - **The trigger:** the Prompt Queue's heading button *Prepare all windows for reload* (the phone's queue page shows
 *   the same editor) and the command *@T: Prepare all windows for reload* (`tomAi.prepareReloadAllWindows`) start a
 *   round: written beside the window requests, sent to every other open window (`reloadRound`), taken part in here.
 * - **The banner:** every Tom panel (the @CHAT panel, the Prompt Queue, the Q&A editor, the Status Page, RUNS — the
 *   phone's start page) attaches to it ({@link attachReloadBanner}) and shows *Preparing for reload* / *Ready for
 *   reload* with the window's running prompts; the starting window adds the windows of the round. Its buttons post
 *   `reloadBannerAction` (`reload`, `cancel`, `cancelHere`), which {@link handleReloadBannerMessage} carries out.
 * - **Kept current:** on every change of the queue, and every {@link BANNER_TICK_MS} while a round is on (the other
 *   windows' parts, *still working* after the bound, *no answer*).
 */

import * as vscode from 'vscode';

import { PromptQueueManager } from '../managers/promptQueueManager';
import {
    clearWindowRoundStates, readAllWindowRoundStates, readReloadRound, reloadBannerModel, reloadRoundOverview, stillWorkingMinutesOf,
    windowRoundKey, writeReloadRound, type ReloadBannerModel, type ReloadRound,
} from '../services/reloadRound';
import { postWindowRequest } from '../services/windowRequests';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { WsPaths } from '../utils/workspacePaths';

/** The other open windows and where a request to one goes (loaded lazily: the control host pulls in the tools). */
function controlHost(): typeof import('./queueControlHost') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded on first use, not with every panel
    return require('./queueControlHost') as typeof import('./queueControlHost');
}

/** The command that starts a round. */
export const PREPARE_RELOAD_COMMAND = 'tomAi.prepareReloadAllWindows';

/** How often the banner looks again while a round is on. */
export const BANNER_TICK_MS = 2_000;

let ownWindowId = '';
let last = '';
let lastModel: ReloadBannerModel | undefined;
const listeners = new Set<(model: ReloadBannerModel | undefined) => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function queue(): PromptQueueManager | undefined {
    try { return PromptQueueManager.instance; } catch { return undefined; }
}

/** The open windows of this machine (this one first), as the overview names them. */
function openWindows(): Array<{ windowId: string; quest: string }> {
    return [{ windowId: ownWindowId, quest: WsPaths.getWorkspaceQuestId() || 'default' }, ...controlHost().otherControlWindows(ownWindowId).map((w) => ({ windowId: w.windowId, quest: w.quest }))];
}

/** The banner of this window now (undefined: it takes part in no round). */
export function currentReloadBanner(now = Date.now()): ReloadBannerModel | undefined {
    const rr = queue()?.reloadRound;
    if (!rr) { return undefined; }
    const starter = rr.round.windowId === ownWindowId;
    // The round as written now: it names the windows that reloaded already.
    const written = readReloadRound();
    const round = written && written.id === rr.round.id ? written : rr.round;
    const overview = starter ? reloadRoundOverview(round, readAllWindowRoundStates(round.id), openWindows(), now) : undefined;
    const minutes = stillWorkingMinutesOf((loadSendToChatConfig() as { reloadRound?: { stillWorkingMinutes?: unknown } } | undefined)?.reloadRound?.stillWorkingMinutes);
    return reloadBannerModel({ round: rr.round, own: rr.state, starter, ...(overview ? { overview } : {}), nowMs: now, stillWorkingMs: minutes * 60_000 });
}

/** Look again: the window's part brought up to date, the banner sent to the panels when it changed. */
export function refreshReloadBanner(): void {
    queue()?.refreshReloadRound();
    const model = currentReloadBanner();
    const text = JSON.stringify(model ?? null);
    if (model && !timer) { timer = setInterval(refreshReloadBanner, BANNER_TICK_MS); }
    if (!model && timer) { clearInterval(timer); timer = undefined; }
    if (text === last) { return; }
    last = text;
    lastModel = model;
    for (const l of [...listeners]) { try { l(model); } catch { /* a panel gone */ } }
}

/**
 * A panel gets the banner now and on every change (`reloadBanner` messages; `banner: null` when none): `post` is its
 * webview's postMessage or its page host's post (a remote page of the phone alike).
 */
export function attachReloadBanner(postMessage: (message: unknown) => unknown): vscode.Disposable {
    const post = (model: ReloadBannerModel | undefined): void => {
        try { void Promise.resolve(postMessage({ type: 'reloadBanner', banner: model ?? null })).catch(() => undefined); } catch { /* the panel is gone */ }
    };
    post(lastModel ?? currentReloadBanner());
    listeners.add(post);
    return { dispose: () => { listeners.delete(post); } };
}

/** A new round's id: `rr-<yymmdd-hhmmss>-<random>`. */
function newRoundId(now = new Date()): string {
    const p = (n: number): string => String(n).padStart(2, '0');
    return `rr-${String(now.getFullYear()).slice(2)}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}-${Math.random().toString(36).slice(2, 6)}`;
}

/** Start a round in every open window of this machine: written, sent to the others, taken part in here. */
export function prepareAllWindowsForReload(): ReloadRound | undefined {
    const qm = queue();
    if (!qm) { void vscode.window.showWarningMessage('The prompt queue is not running in this window.'); return undefined; }
    const round: ReloadRound = { id: newRoundId(), windowId: ownWindowId, quest: WsPaths.getWorkspaceQuestId() || 'default', at: new Date().toISOString() };
    clearWindowRoundStates();
    writeReloadRound(round);
    const { otherControlWindows, requestTargetOf } = controlHost();
    const others = otherControlWindows(ownWindowId);
    for (const w of others) {
        postWindowRequest(requestTargetOf(w.windowId, others), { type: 'reloadRound', round, from: ownWindowId }, { reply: false, watch: true });
    }
    qm.startReloadRound(round);
    refreshReloadBanner();
    return round;
}

/** Cancel the round in every window: their parked prompts go on, their runs resume; the round ends. */
export function cancelReloadRoundEverywhere(): void {
    const round = readReloadRound() ?? queue()?.reloadRound?.round;
    if (round) {
        const { otherControlWindows, requestTargetOf } = controlHost();
        const others = otherControlWindows(ownWindowId);
        for (const w of others) {
            postWindowRequest(requestTargetOf(w.windowId, others), { type: 'reloadRoundCancel', roundId: round.id, from: ownWindowId }, { reply: false, watch: true });
        }
    }
    queue()?.cancelReloadRound({ by: 'by Cancel' });
    writeReloadRound(undefined);
    clearWindowRoundStates();
    refreshReloadBanner();
}

/** A banner button or the queue heading button; answers whether the message was one of them. */
export function handleReloadBannerMessage(msg: unknown): boolean {
    const m = msg as { type?: unknown; action?: unknown } | undefined;
    if (m?.type === 'prepareReloadAllWindows') { prepareAllWindowsForReload(); return true; }
    if (m?.type !== 'reloadBannerAction') { return false; }
    switch (m.action) {
        case 'reload': void vscode.commands.executeCommand('workbench.action.reloadWindow'); break;
        case 'cancel': cancelReloadRoundEverywhere(); break;
        case 'cancelHere': {
            const rr = queue()?.reloadRound;
            queue()?.cancelReloadRound({ by: 'by Cancel here' });
            // This window left the round: the starting window's overview clears it (no *no answer*).
            const written = readReloadRound();
            if (rr && written && written.id === rr.round.id) {
                writeReloadRound({ ...written, left: [...new Set([...(written.left ?? []), windowRoundKey(rr.state.quest)])] });
            }
            refreshReloadBanner();
            break;
        }
        default: return false;
    }
    return true;
}

/** Register the command and keep the banner current (activation). */
export function registerReloadRound(context: vscode.ExtensionContext, windowId: string): void {
    ownWindowId = windowId;
    context.subscriptions.push(vscode.commands.registerCommand(PREPARE_RELOAD_COMMAND, () => prepareAllWindowsForReload()));
    void PromptQueueManager.whenReady().then((qm) => {
        context.subscriptions.push(qm.onDidChange(() => refreshReloadBanner()));
        refreshReloadBanner();
    });
    context.subscriptions.push({ dispose: () => { if (timer) { clearInterval(timer); timer = undefined; } listeners.clear(); } });
}
