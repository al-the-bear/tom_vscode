/**
 * The remote ask (the idea remote_control, part-mdbrowser): an MD Browser ask, a run waiting at a review and a
 * process decision, answered from a paired phone on the MD Browser's remote page (handlers/markdownBrowser-handler.ts
 * runs the page's session; this module is its ask bar).
 *
 * - **Finding the ask** ({@link RemoteMdAsk.open}): by its request id, among the master window's own asks and the
 *   asks every other window publishes (`interactions/<windowId>.json`); the page shows the ask's document with its
 *   bar (`askBar`: the agent's buttons, *Keep this file*, the deadline).
 * - **Following it**: while the page is open the ask's window is read every few seconds; when the ask leaves it
 *   (answered at the desk or by a deputy, timed out, its prompt cancelled, its panel closed) the bar goes with "This
 *   ask is closed." and, once the asking quest's Q&A trail has it, the outcome line (the journal of the click).
 * - **A click** (`askAnswer`): the master's own ask goes to its slot directly; another window's as the window request
 *   `answerAsk` with an `mdButton` response naming the device, with a reply (done; refused — the ask was already
 *   closed; not taken after 30 s). Refused or not taken: the bar is shown again with the reason. Done: the outcome
 *   (Finish review round's, a gate decision's) is posted as a toast and under the closed bar.
 * - **A decision left open for the phone** (Decisions DP-part-mdbrowser-2): when the click led to a decision — Finish
 *   review round reaching one, Back to the decision — the bar is replaced by the decision's choices; a tap takes one
 *   through the window request `takeProcessDecision` in the run's window (directly in the master's own).
 * - **A run waiting at a review without an open ask** (Decisions DP-part-mdbrowser-3): its page carries Finish review
 *   round, carried to the run's window by the window request `finishReviewRound`.
 *
 * vscode-free: everything outside comes in as {@link RemoteMdAskDeps}.
 */

import {
    mdAskOfView, mdBarRun, mdDecisionBar, mdOpenDecisionOf, mdReviewBar,
    type MdAskView, type MdOpenDecision, type MdRemoteBar,
} from '../utils/mdBrowserRemote';
import type { PageNotifyLevel } from '../utils/pageHost';

/** How often the ask's window and the journal are read while the page is open (ms). */
export const REMOTE_ASK_FOLLOW_MS = 2_000;
/** How long the journal is read for an outcome after the ask closed (ms). */
export const REMOTE_ASK_OUTCOME_WAIT_MS = 60_000;

/** How an action carried to a window went (the bridge's `act`). */
export interface RemoteAskActOutcome {
    state: 'done' | 'refused' | 'notTaken';
    text: string;
    data?: Record<string, unknown>;
}

/** What the remote ask reads and writes outside itself. */
export interface RemoteMdAskDeps {
    /** The master's own window id. */
    ownWindowId: string;
    /** The device the page is on (a click names it). */
    deviceName: string;
    /** The master window's own open asks. */
    ownAsks(): MdAskView[];
    /** The asks window `windowId` published (another window). */
    windowAsks(windowId: string): MdAskView[];
    /** Every other window's published asks. */
    otherAsks(): Array<{ windowId: string; interactions: MdAskView[] }>;
    /** Click a button of the master's own ask; answers its outcome, undefined when the ask is not open. */
    clickOwn(requestId: string, buttonId: string, keepFile: boolean): Promise<{ ok: boolean; summary: string; decision?: MdOpenDecision } | undefined>;
    /** Carry a window request to window `windowId` with a reply (the bridge's `act`). */
    act(windowId: string, request: Record<string, unknown> & { type: string }): Promise<RemoteAskActOutcome>;
    /** The master's own runs: take a decision's option, finish a review round. */
    takeDecisionHere(run: string, label: string): Promise<{ ok: boolean; detail?: string; error?: string }>;
    finishReviewHere(run: string): Promise<{ ok: boolean; detail?: string; error?: string; data?: Record<string, unknown> }>;
    /** The outcome the asking quest's Q&A trail holds for ask `requestId`, once written. */
    journalOutcome(quest: string | undefined, requestId: string): string | undefined;
    /** The page's bar and toasts. */
    page: {
        showBar(bar: MdRemoteBar): void;
        clearBar(requestId: string, note: string): void;
        notify(level: PageNotifyLevel, text: string): void;
    };
    now?(): number;
    setInterval?(fn: () => void, ms: number): unknown;
    clearInterval?(handle: unknown): void;
    followMs?: number;
    outcomeWaitMs?: number;
}

/** An ask found: its window and published view. */
export interface FoundAsk {
    windowId: string;
    view: MdAskView;
    file: string;
    bar: MdRemoteBar;
}

/** The text after a bridge outcome's `done: `. */
function doneText(outcome: RemoteAskActOutcome): string {
    return outcome.text.replace(/^done:\s*/, '') || 'done';
}

/** The remote ask bar of one page session (see the module comment). */
export class RemoteMdAsk {
    private current?: FoundAsk;
    /** The bar shown now (the ask's, a review's, a decision's): re-shown when a click is refused. */
    private bar?: MdRemoteBar;
    /** The window of the run a review or decision bar stands for. */
    private runWindow?: string;
    private timer: unknown;
    private clicked = false;
    private closedAt?: number;
    private outcomePosted = false;

    constructor(private readonly deps: RemoteMdAskDeps) {}

    /** Find ask `requestId` in the master window or any other window that publishes it. */
    find(requestId: string): FoundAsk | undefined {
        const pick = (windowId: string, views: readonly MdAskView[]): FoundAsk | undefined => {
            for (const view of views) {
                const ask = mdAskOfView(view);
                if (ask && (ask.bar.requestId === requestId || view.id === requestId)) { return { windowId, view, ...ask }; }
            }
            return undefined;
        };
        return pick(this.deps.ownWindowId, this.deps.ownAsks())
            ?? this.deps.otherAsks().map((w) => pick(w.windowId, w.interactions)).find((f) => f !== undefined);
    }

    /** Open the page on ask `requestId`: its file and bar, followed from now on; undefined when no window lists it. */
    open(requestId: string): FoundAsk | undefined {
        const found = this.find(requestId);
        if (!found) { return undefined; }
        this.current = found;
        this.bar = found.bar;
        this.follow();
        return found;
    }

    /** Open the page on a run of window `windowId` waiting at a review: the bar carries Finish review round. */
    openReview(windowId: string, run: string, position: string): MdRemoteBar {
        this.runWindow = windowId;
        this.bar = mdReviewBar(run, position);
        return this.bar;
    }

    /** The bar to show when the page (re)starts. */
    get shownBar(): MdRemoteBar | undefined {
        return this.bar;
    }

    /** The ask the page is on. */
    get ask(): FoundAsk | undefined {
        return this.current;
    }

    /** A click on the bar (`askAnswer`). */
    async click(requestId: string, buttonId: string, keepFile: boolean): Promise<void> {
        const run = mdBarRun(requestId);
        if (run?.kind === 'decision') { await this.takeDecision(run.run, buttonId); return; }
        if (run?.kind === 'review') { await this.finishReview(run.run); return; }
        const ask = this.current && this.current.bar.requestId === requestId ? this.current : this.find(requestId);
        if (!ask) {
            this.deps.page.clearBar(requestId, 'This ask is closed.');
            this.deps.page.notify('warning', 'This ask is closed.');
            return;
        }
        this.clicked = true;
        if (ask.windowId === this.deps.ownWindowId) {
            const outcome = await this.deps.clickOwn(ask.bar.requestId, buttonId, keepFile);
            if (!outcome) { this.refused(ask.bar, 'This ask was already answered.'); return; }
            this.done(ask.bar.requestId, outcome.summary, outcome.decision);
            return;
        }
        const outcome = await this.deps.act(ask.windowId, {
            type: 'answerAsk', id: ask.view.id,
            response: { type: 'mdButton', buttonId, keepFile, from: this.deps.deviceName },
        });
        if (outcome.state === 'done') { this.done(ask.bar.requestId, doneText(outcome), mdOpenDecisionOf(outcome.data)); return; }
        this.refused(ask.bar, outcome.state === 'refused' ? 'This ask was already answered.' : `Not taken: ${outcome.text}`);
    }

    /** A click went through: its outcome told, a decision left open offered in place of the bar. */
    private done(requestId: string, summary: string, decision?: MdOpenDecision): void {
        this.outcomePosted = true;
        this.deps.page.notify('info', summary);
        if (decision && decision.options.length) {
            this.runWindow = this.current?.windowId ?? this.runWindow ?? this.deps.ownWindowId;
            this.deps.page.clearBar(requestId, summary);
            this.bar = mdDecisionBar(decision.run, decision.where, decision.options);
            this.deps.page.showBar(this.bar);
            return;
        }
        this.deps.page.clearBar(requestId, summary);
        this.bar = undefined;
    }

    /** A click refused or not taken: the bar again, the reason told. */
    private refused(bar: MdRemoteBar, reason: string): void {
        this.clicked = false;
        this.deps.page.notify('warning', reason);
        this.deps.page.showBar(bar);
    }

    /** A decision's choice tapped: taken in the run's window. */
    private async takeDecision(run: string, buttonId: string): Promise<void> {
        const bar = this.bar;
        const label = bar?.buttons.find((b) => b.id === buttonId)?.label;
        if (!bar || !label) { this.deps.page.notify('warning', 'This decision is no longer offered here.'); return; }
        const windowId = this.runWindow ?? this.deps.ownWindowId;
        const outcome = windowId === this.deps.ownWindowId
            ? this.asAct(await this.deps.takeDecisionHere(run, label))
            : await this.deps.act(windowId, { type: 'takeProcessDecision', run, label });
        if (outcome.state === 'done') {
            const text = doneText(outcome);
            this.deps.page.notify('info', text);
            this.deps.page.clearBar(bar.requestId, text);
            this.bar = undefined;
            return;
        }
        this.refused(bar, outcome.state === 'refused' ? `The decision was not taken: ${outcome.text}` : `Not taken: ${outcome.text}`);
    }

    /** Finish review round on a run waiting without an ask: in the run's window. */
    private async finishReview(run: string): Promise<void> {
        const bar = this.bar ?? mdReviewBar(run, '');
        const windowId = this.runWindow ?? this.deps.ownWindowId;
        const outcome = windowId === this.deps.ownWindowId
            ? this.asAct(await this.deps.finishReviewHere(run))
            : await this.deps.act(windowId, { type: 'finishReviewRound', run });
        if (outcome.state === 'done') { this.done(bar.requestId, doneText(outcome), mdOpenDecisionOf(outcome.data)); return; }
        this.refused(bar, outcome.state === 'refused' ? `Finish review round was refused: ${outcome.text}` : `Not taken: ${outcome.text}`);
    }

    /** A master-window outcome in the bridge's terms. */
    private asAct(o: { ok: boolean; detail?: string; error?: string; data?: Record<string, unknown> }): RemoteAskActOutcome {
        return o.ok
            ? { state: 'done', text: o.detail ?? 'done', ...(o.data ? { data: o.data } : {}) }
            : { state: 'refused', text: o.error ?? 'refused' };
    }

    /** Follow the ask's window: its leaving clears the bar; the journal's outcome follows. */
    private follow(): void {
        this.stop();
        const every = this.deps.followMs ?? REMOTE_ASK_FOLLOW_MS;
        const set = this.deps.setInterval ?? ((fn: () => void, ms: number) => { const t = setInterval(fn, ms); t.unref?.(); return t; });
        this.timer = set(() => this.check(), every);
    }

    /** One look at the ask's window and the journal. */
    check(): void {
        const ask = this.current;
        if (!ask) { this.stop(); return; }
        const now = (this.deps.now ?? Date.now)();
        if (this.closedAt === undefined) {
            const views = ask.windowId === this.deps.ownWindowId ? this.deps.ownAsks() : this.deps.windowAsks(ask.windowId);
            if (views.some((v) => v.id === ask.view.id)) { return; }
            this.closedAt = now;
            // A click of this page clears its own bar with its outcome; an ask closed elsewhere says so.
            if (!this.clicked && this.bar?.requestId === ask.bar.requestId) {
                this.deps.page.clearBar(ask.bar.requestId, 'This ask is closed.');
                this.bar = undefined;
            }
        }
        if (this.outcomePosted || now - this.closedAt > (this.deps.outcomeWaitMs ?? REMOTE_ASK_OUTCOME_WAIT_MS)) { this.stop(); return; }
        const quest = typeof ask.view.data.quest === 'string' ? ask.view.data.quest : ask.view.quest;
        const outcome = this.deps.journalOutcome(quest, ask.bar.requestId);
        if (!outcome) { return; }
        this.outcomePosted = true;
        this.deps.page.notify('info', outcome);
        this.deps.page.clearBar(ask.bar.requestId, `This ask is closed: ${outcome}`);
        this.stop();
    }

    /** Stop following. */
    stop(): void {
        if (this.timer !== undefined) { (this.deps.clearInterval ?? ((h: unknown) => clearInterval(h as NodeJS.Timeout)))(this.timer); }
        this.timer = undefined;
    }

    dispose(): void {
        this.stop();
    }
}
