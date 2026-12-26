/**
 * The run list (the idea remote_control, part-queue): what a window's Queue tab shows on the remote when that window's
 * relay does not work, so its queue editor cannot run there. It runs in the master and shows each run of the window as
 * the window's state file holds it — its state, detail, position, pending count and failed item — with the run controls
 * it offers (utils/queueRunActions.ts). Its buttons go to the window as window requests with a reply: Pause / Resume
 * `controlRun`, Proceed `proceedRun` (with the position the phone showed as `expect`; a user's own step refused until
 * the phone confirmed it with the desk's text, then sent again with `confirmed`), Resend `resendItem`. The item list is
 * not rebuilt from the queue's files: that would be a second queue editor.
 *
 * The page is `media/remote/runList.html` with `runList.js`; the window state files come in as {@link RunListDeps}.
 */

import { queueRunActions, type QueueRunAction, type QueueRunActionButton } from '../utils/queueRunActions';
import type { RunActivityEntry } from '../utils/runActivity';
import type { PageHost } from '../utils/pageHost';
import type { UserActionConfirmation } from '../utils/processActionPrompt';
import type { RemotePageRegistration, RemoteActOutcome } from './remoteBridge-handler';
import type { WindowRequest } from '../services/windowRequests';
import { loadAllWindowStates } from '../services/windowState';
import { readMediaText } from '../utils/webviewLoader';

/** One run as the run list shows it. */
export interface RunListRow {
    run: string;
    state: string;
    detail?: string;
    position?: string;
    subject?: string;
    pending: number;
    failed?: { item: string; title: string; reason: string };
    actions: QueueRunActionButton[];
}

/** What the run list shows of a window. */
export interface RunListModel {
    windowId: string;
    quest: string;
    runs: RunListRow[];
    /** Why the list is shown instead of the queue editor. */
    note: string;
}

/** The rows of a window's runs, as its state file holds them. */
export function runListRows(entries: readonly RunActivityEntry[]): RunListRow[] {
    return entries.filter((e) => !e.hidden).map((e) => ({
        run: e.run,
        state: e.state,
        ...(e.detail ? { detail: e.detail } : {}),
        ...(e.position ? { position: e.position } : {}),
        ...(e.subject ? { subject: e.subject } : {}),
        pending: e.pending,
        ...(e.failed ? { failed: e.failed } : {}),
        actions: queueRunActions(e),
    }));
}

/** What the run list reads. */
export interface RunListDeps {
    /** The runs window `windowId` published in its state file, and its quest. */
    readWindow(windowId: string): { quest: string; runs: RunActivityEntry[] } | undefined;
    /** Carry a window request to the window with a reply (the bridge's `act`). */
    act(windowId: string, request: WindowRequest): Promise<RemoteActOutcome>;
    /** Read the list again this long after an action (the window rewrites its state file within a second). */
    refreshMs?: number;
    setTimer?(fn: () => void, ms: number): void;
}

/** The note the run list carries. */
export const RUN_LIST_NOTE = 'This window\'s relay is not working, so its Prompt Queue cannot open here: its runs from its state file, with Pause, Resume, Proceed and Resend.';

/** The model of window `windowId`'s run list. */
export function runListModel(windowId: string, deps: Pick<RunListDeps, 'readWindow'>): RunListModel {
    const w = deps.readWindow(windowId);
    return { windowId, quest: w?.quest ?? '', runs: runListRows(w?.runs ?? []), note: RUN_LIST_NOTE };
}

/** The run list's session: the model posted on `ready` and after each action, the buttons sent as window requests. */
export class RunListSession {
    constructor(
        private readonly host: PageHost,
        private readonly windowId: string,
        private readonly by: string,
        private readonly deps: RunListDeps,
    ) {}

    /** Post the list as the state file holds it now. */
    post(): void {
        void this.host.post({ type: 'runList', model: runListModel(this.windowId, this.deps) });
    }

    async onMessage(msg: Record<string, unknown>): Promise<void> {
        if (msg.type === 'ready') { this.post(); return; }
        if (msg.type !== 'runAction') { return; }
        const run = typeof msg.run === 'string' ? msg.run : '';
        const action = msg.action as QueueRunAction;
        const row = runListModel(this.windowId, this.deps).runs.find((r) => r.run === run);
        if (!row || !row.actions.some((a) => a.action === action)) {
            this.host.notify('warning', `Run ${run} does not offer ${String(action)} now.`);
            this.post();
            return;
        }
        await this.act(row, action);
        this.post();
        (this.deps.setTimer ?? ((fn, ms) => { setTimeout(fn, ms).unref?.(); }))(() => this.post(), this.deps.refreshMs ?? 1_500);
    }

    private async act(row: RunListRow, action: QueueRunAction): Promise<void> {
        const send = (request: WindowRequest): Promise<RemoteActOutcome> => this.deps.act(this.windowId, request);
        switch (action) {
            case 'pause':
            case 'resume':
                await send({ type: 'controlRun', action, run: row.run, by: this.by });
                return;
            case 'resend':
                await send({ type: 'resendItem', run: row.run, ...(row.failed ? { itemId: row.failed.item } : {}), mode: 'resend', by: this.by });
                return;
            case 'proceed': {
                const expect = row.position ?? '';
                const first = await send({ type: 'proceedRun', run: row.run, by: this.by, expect });
                const step = (first.data as { userStep?: UserActionConfirmation } | undefined)?.userStep;
                if (first.state !== 'refused' || !step) { return; }
                // The user's own step: confirmed on the phone with the desk's text, then sent again (DP-part-queue-3).
                if (!(await this.host.confirm({ title: step.message, text: step.detail, confirmLabel: step.confirm }))) { return; }
                await send({ type: 'proceedRun', run: row.run, by: this.by, expect, confirmed: true });
                return;
            }
        }
    }
}

/** The live window states: the runs a window published. */
function liveReadWindow(windowId: string): { quest: string; runs: RunActivityEntry[] } | undefined {
    const state = loadAllWindowStates().find((w) => w.windowId === windowId);
    return state ? { quest: state.activeQuest ?? '', runs: (state.runs ?? []) as RunActivityEntry[] } : undefined;
}

/** The queue editor's fallback registration: the run list (see the module comment). */
export function queueRunListRegistration(): NonNullable<RemotePageRegistration['fallback']> {
    return {
        messages: ['ready', 'runAction'],
        readyTypes: ['ready'],
        compose: (ctx) => ({
            html: readMediaText('remote', 'runList.html'),
            init: { model: runListModel(ctx.window?.windowId ?? ctx.page.windowId, { readWindow: liveReadWindow }) },
        }),
        createSession: (host, ctx) => {
            let ref = 0;
            const windowId = ctx.window?.windowId ?? ctx.page.windowId;
            const session = new RunListSession(host, windowId, `remote:${ctx.deviceName}`, {
                readWindow: liveReadWindow,
                act: (w, request) => ctx.act(ref, w, request),
            });
            return { onMessage: (message, seq) => { ref = seq; return session.onMessage(message); }, dispose: () => undefined };
        },
    };
}
