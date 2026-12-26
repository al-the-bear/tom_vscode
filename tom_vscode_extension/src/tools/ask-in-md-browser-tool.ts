/**
 * `tomAi_askInMdBrowser` — an agent asks through a document: the file opens in
 * the MD Browser with the agent's buttons (`{id, label}`) and a *Keep this
 * file* checkbox (on by default) in the top area, and the tool blocks until a
 * button is clicked.
 *
 * It behaves like `tomAi_askUser`: the round awaits the answer, so the prompt
 * queue is held while it waits; one such ask is open per process run; there is no
 * deadline unless the model asks for one (`timeoutMinutes`) or the user's
 * standing ceiling (`maxWaitMinutes`) sets one. The answer is
 * `{button, keepFile, ...}`; when the box is unchecked as the flow goes on —
 * a click, a timeout, the panel closed — the file is deleted.
 *
 * vscode-free: the MD Browser side (open the panel with the bar, take it off,
 * close the panel, delete the file) comes in through {@link AskInMdBrowserDeps};
 * the live wiring is in `handlers/markdownBrowser-handler.ts`.
 */

import { currentInteractionRun, currentQueueItemId, whileWaitingForUser } from '../services/userWaits';
import { userInteractions } from '../services/userInteractions';
import { registerAskCancel } from '../services/askOwners';
import * as fs from 'fs';
import * as path from 'path';
import { SharedToolDefinition } from './shared-tool-registry';
import { isInsideWorkspace, resolveAgainstWsRoot } from './file-primitives';
import { resolveAskTimeoutMs } from '../utils/askTimeout';
import type { QuestionAskedEntry, QuestionLogEntry } from '../utils/questionsLogFormat';
import { finishReviewSummary, type FinishReviewOutcome } from '../services/finishReviewRound';
import { markDecisionReopened } from '../services/decisionHelpers';
import { gateDecisionSummary, type GateDecisionOutcome } from '../services/gateDecision';

/** The button `finishReviewRound` adds; its click confirms the review and moves the process on. */
export const FINISH_REVIEW_BUTTON: AskMdButton = { id: 'finish', label: 'Finish review round' };

/** The button `reopenDecision` adds; its click opens the process decision again (the advice note stays open). */
export const REOPEN_DECISION_BUTTON: AskMdButton = { id: 'decide', label: 'Back to the decision' };

/** The id of the button `reopenDecision` adds for the decision's option `index` (0-based): its click takes that option. */
export const decisionOptionButtonId = (index: number): string => `decide-${index + 1}`;

/** At most this many buttons in the bar. */
export const MAX_ASK_MD_BUTTONS = 8;

export interface AskMdButton {
    id: string;
    label: string;
}

/** What the webview's top area shows while the ask is open. */
export interface AskMdBar {
    requestId: string;
    title?: string;
    buttons: AskMdButton[];
    keepFile: boolean;
    /** Epoch ms the timeout fires; undefined: no deadline. */
    timeoutAt?: number;
}

export type AskMdSource = 'click' | 'timeout' | 'closed' | 'cancel';

/**
 * Where a click came from: a paired phone (`remote`: the device's name; the idea remote_control, part-mdbrowser)
 * opens no modal dialog in this window — a decision after Finish review round, or Back to the decision, is left open
 * and its choices go back to the phone (Decisions DP-part-mdbrowser-2).
 */
export interface AskClickOrigin {
    remote?: string;
}

/** What a click set off, once it has: the summary line, and a decision left open for the phone. */
export interface AskClickOutcome {
    ok: boolean;
    summary: string;
    decision?: { run: string; where: string; options: string[] };
}

type TimerHandle = ReturnType<typeof setTimeout>;

/** The MD Browser side and the collaborators of the ask. */
export interface AskInMdBrowserDeps {
    workspaceRoot: string | undefined;
    exists(absPath: string): boolean;
    /** Open (or reveal) a panel on the file and show the bar; answers its panel id. */
    openWithBar(absPath: string, bar: AskMdBar): string | undefined;
    /** Bring panel `panelId` to the front (the Q&A editor card's Show it, a waiting item's indicator). */
    revealPanel?(panelId: string): void;
    /** Take the bar off the panel, leaving `note` in its place. */
    clearBar(panelId: string, requestId: string, note: string): void;
    closePanel(panelId: string): void;
    deleteFile(absPath: string): void;
    /** Read the document (the Q&A trail keeps it as shown and as answered); default `fs.readFileSync`. */
    readFile?(absPath: string): string;
    /** The user's standing ceiling for asks, in minutes (0 / absent: none). */
    ceilingMinutes?(): number | undefined;
    /** The asking window's quest, published with the ask (a remote page shows it). */
    quest?(): string | undefined;
    /** The resolved exchange, for the quest's Q&A journal (the answer of the question {@link logAsked} wrote). */
    log?(entry: QuestionLogEntry): void;
    /** The question as it is asked, for the quest's Q&A journal. */
    logAsked?(entry: QuestionAskedEntry): void;
    now?(): number;
    setTimer?(ms: number, cb: () => void): TimerHandle;
    clearTimer?(handle: TimerHandle): void;
    genId?(): string;
    /**
     * Finish review round (`finishReviewRound`): why the button cannot be
     * offered now, and the click — confirm the review, move the process on,
     * queue the next step's prompt or open the decision.
     */
    finishReview?: { unavailable(run?: string): string | undefined; run(run?: string, opts?: { remote?: boolean }): Promise<FinishReviewOutcome> };
    /**
     * Back to the decision (`reopenDecision`): why it cannot be offered now,
     * reopening the decision, the decision's options (one button each, before
     * Back to the decision) and taking one of them.
     */
    reopenDecision?: { unavailable(run?: string): string | undefined; run(run?: string): Promise<void>; options?(run?: string): string[]; take?(label: string, run?: string): Promise<void> };
    /**
     * The gate decision (`gateDecision`, vscimpb85): why it cannot be offered
     * now, the choices of the decision after the gate, and the click — end the
     * gate's step, then take the choice as Decide… does.
     */
    gateDecision?: { unavailable(run?: string): string | undefined; options(run?: string): string[]; take(label: string, run?: string): Promise<GateDecisionOutcome> };
}

interface OpenAsk {
    bar: AskMdBar;
    panelId: string;
    absPath: string;
    file: string;
    keepFile: boolean;
    askedAt: number;
    timer: TimerHandle | undefined;
    deps: AskInMdBrowserDeps;
    /** Set when the ask carries the Finish review round button. */
    finishReview?: (opts?: { remote?: boolean }) => Promise<FinishReviewOutcome>;
    /** The decision's options, read when Back to the decision is clicked on a phone. */
    decisionLabels?: () => string[];
    /** Set when the ask carries the Back to the decision button. */
    reopenDecision?: () => Promise<void>;
    /** The decision's options on the bar, by button id: the click takes the option. */
    decisionOptions?: Map<string, string>;
    takeDecision?: (label: string) => Promise<void>;
    /** The Back to the decision button was clicked. */
    decisionReopened?: boolean;
    /** One of the decision's options was clicked: the extension takes it. */
    decisionTaken?: string;
    /** The gate decision's choices on the bar, by button id (`gateDecision`): the click ends the gate's step and takes it. */
    gateOptions?: Map<string, string>;
    takeGate?: (label: string) => Promise<GateDecisionOutcome>;
    /** Unregisters the cancel from the send that asked (services/askOwners.ts). */
    unregisterOwner?: () => void;
    /** The process run the asking turn works in (vscimpb81): one open ask per run. */
    run?: string;
    /** The device a phone's click came from (the journal names it). */
    clickedFrom?: string;
    /** Takes it out of the Q&A editor's list (services/userInteractions.ts). */
    removeInteraction?: (outcome?: string) => void;
    resolve(answer: string): void;
}

/**
 * The one open ask. The webview's messages (a click, the checkbox) and the
 * panel's close come in here by request id; a stale id is ignored.
 */
export class MdBrowserAskSlot {
    /** The open ask of each process run (vscimpb81). */
    private readonly asks = new Map<string, OpenAsk>();

    /** Whether run `run` has an open ask (any run when omitted). */
    hasOpen(run?: string): boolean { return run === undefined ? this.asks.size > 0 : this.asks.has(run); }

    /** The open ask of run `run` (the first open one when omitted). */
    current(run?: string): { requestId: string; panelId: string } | undefined {
        const ask = run === undefined ? [...this.asks.values()][0] : this.asks.get(run);
        return ask ? { requestId: ask.bar.requestId, panelId: ask.panelId } : undefined;
    }

    /** Whether panel `panelId` holds an open ask's bar (another run's ask then opens a panel of its own). */
    hasPanel(panelId: string): boolean {
        return [...this.asks.values()].some((a) => a.panelId === panelId);
    }

    private byRequest(requestId: string): OpenAsk | undefined {
        return [...this.asks.values()].find((a) => a.bar.requestId === requestId);
    }

    private release(ask: OpenAsk, outcome?: string): void {
        const run = ask.run ?? 'default';
        if (this.asks.get(run) === ask) { this.asks.delete(run); }
        ask.unregisterOwner?.();
        ask.removeInteraction?.(outcome);
    }

    begin(ask: OpenAsk): void {
        this.asks.set(ask.run ?? 'default', ask);
        // The prompt that asks owns the question: when it ends unanswered, the ask is cancelled.
        ask.unregisterOwner = registerAskCancel(() => { if (this.asks.get(ask.run ?? 'default') === ask) { this.finish('cancel', undefined, ask); } });
    }

    /** Drop an ask that could not open (its panel did not); the only open one when `ask` is omitted. */
    abandon(ask: OpenAsk | undefined = [...this.asks.values()][0]): void {
        if (!ask) { return; }
        if (ask.timer !== undefined) { (ask.deps.clearTimer ?? clearTimeout)(ask.timer); }
        this.release(ask);
    }

    setKeepFile(requestId: string, keepFile: boolean): boolean {
        const ask = this.byRequest(requestId);
        if (!ask) { return false; }
        ask.keepFile = keepFile;
        return true;
    }

    /**
     * A button of the ask `requestId` clicked (the bar, the queue item's ask panel, a deputy, a phone); answers whether
     * the ask is open and has the button. `origin.remote`: a phone's click opens no modal here. `onOutcome` hears what
     * the click set off once it has (the summary, a decision left open for the phone).
     */
    click(requestId: string, buttonId: string, keepFile: boolean, origin: AskClickOrigin = {}, onOutcome?: (outcome: AskClickOutcome) => void): boolean {
        const open = this.byRequest(requestId);
        if (!open) { return false; }
        const button = open.bar.buttons.find((b) => b.id === buttonId);
        if (!button) { return false; }
        open.keepFile = keepFile;
        open.clickedFrom = origin.remote;
        const report = (outcome: AskClickOutcome): void => { try { onOutcome?.(outcome); } catch { /* the listener's problem */ } };
        if (button.id === FINISH_REVIEW_BUTTON.id && open.finishReview) {
            this.finishReviewClick(open, button, origin, report);
            return true;
        }
        const gateOption = open.gateOptions?.get(button.id);
        if (gateOption !== undefined && open.takeGate) {
            this.gateDecisionClick(open, button, gateOption, report);
            return true;
        }
        const option = open.decisionOptions?.get(button.id);
        if (option !== undefined && open.takeDecision) {
            // One of the decision's own choices: taken here, as the Decide… dialog takes it.
            const take = open.takeDecision;
            open.decisionTaken = option;
            markDecisionReopened();
            this.finish('click', button, open);
            void take(option).then(() => report({ ok: true, summary: `Decided: ${option}` }), (e: unknown) => report({ ok: false, summary: `The decision could not be taken: ${(e as Error)?.message ?? e}` }));
            return true;
        }
        if (button.id === REOPEN_DECISION_BUTTON.id && open.reopenDecision) {
            open.decisionReopened = true;
            markDecisionReopened();
            this.finish('click', button, open);
            if (origin.remote) {
                // From a phone no dialog opens at the desk: the decision stays open and its choices go to the phone.
                const options = open.decisionLabels?.() ?? [...(open.decisionOptions?.values() ?? [])];
                report({ ok: true, summary: 'Back to the decision: it is left open for the phone.', decision: { run: open.run ?? 'default', where: '', options } });
                return true;
            }
            // The advice note stays open beside the dialog; the decision is the user's again.
            const reopen = open.reopenDecision;
            void reopen().catch(() => undefined);
            report({ ok: true, summary: 'Back to the decision: the Decide… dialog opened at the desk.' });
            return true;
        }
        this.finish('click', button, open);
        report({ ok: true, summary: `Answered: ${button.label}` });
        return true;
    }

    /** {@link click}, answering once the click's consequences are known; undefined when the ask is not open (or lacks the button). */
    clickWithOutcome(requestId: string, buttonId: string, keepFile: boolean, origin: AskClickOrigin = {}): Promise<AskClickOutcome | undefined> {
        return new Promise((resolve) => {
            if (!this.click(requestId, buttonId, keepFile, origin, resolve)) { resolve(undefined); }
        });
    }

    private finishReviewClick(ask: OpenAsk, button: AskMdButton, origin: AskClickOrigin, report: (outcome: AskClickOutcome) => void): void {
        this.release(ask);
        const deps = ask.deps;
        if (ask.timer !== undefined) { (deps.clearTimer ?? clearTimeout)(ask.timer); }
        let fileDeleted = false;
        let deleteError: string | undefined;
        try { deps.closePanel(ask.panelId); } catch { /* already gone */ }
        if (!ask.keepFile) {
            try { deps.deleteFile(ask.absPath); fileDeleted = true; } catch (e) { deleteError = (e as Error).message; }
        }
        const run = ask.finishReview!;
        void run({ remote: !!origin.remote }).catch((e): FinishReviewOutcome => ({ ok: false, error: (e as Error).message })).then((review) => {
            journal(ask, 'click', button, finishReviewSummary(review));
            report({
                ok: review.ok, summary: finishReviewSummary(review),
                ...(review.ok && review.open ? { decision: { run: ask.run ?? 'default', where: review.where, options: review.options ?? [] } } : {}),
            });
            ask.resolve(JSON.stringify({
                button: button.id, keepFile: ask.keepFile, label: button.label, fileDeleted,
                ...(deleteError ? { deleteError } : {}),
                panelClosed: true, review, summary: finishReviewSummary(review), file: ask.file, panelId: ask.panelId,
            }));
        });
    }

    /**
     * A gate decision's choice: the document stays open (the bar gives way to
     * the choice) unless its file is not kept; the gate's step is ended and the
     * choice taken; the answer reports what happened once it has.
     */
    private gateDecisionClick(ask: OpenAsk, button: AskMdButton, option: string, report: (outcome: AskClickOutcome) => void): void {
        this.release(ask);
        const deps = ask.deps;
        if (ask.timer !== undefined) { (deps.clearTimer ?? clearTimeout)(ask.timer); }
        let fileDeleted = false;
        let deleteError: string | undefined;
        if (!ask.keepFile) {
            try { deps.closePanel(ask.panelId); deps.deleteFile(ask.absPath); fileDeleted = true; } catch (e) { deleteError = (e as Error).message; }
        } else {
            try { deps.clearBar(ask.panelId, ask.bar.requestId, `Decided: ${option}`); } catch { /* the panel is gone */ }
        }
        const take = ask.takeGate!;
        void take(option).catch((e): GateDecisionOutcome => ({ ok: false, error: (e as Error).message })).then((gate) => {
            journal(ask, 'click', button, gateDecisionSummary(gate));
            report({ ok: gate.ok, summary: gateDecisionSummary(gate) });
            ask.resolve(JSON.stringify({
                button: button.id, keepFile: ask.keepFile, label: button.label, decisionTaken: option, fileDeleted,
                ...(deleteError ? { deleteError } : {}),
                gate, summary: gateDecisionSummary(gate), file: ask.file, panelId: ask.panelId,
            }));
        });
    }

    /** The panel carrying the ask was closed. */
    panelClosed(panelId: string): void {
        for (const ask of [...this.asks.values()]) {
            if (ask.panelId === panelId) { this.finish('closed', undefined, ask); }
        }
    }

    /** Queue stop / window dispose: the ask ends unanswered. */
    cancel(): void {
        for (const ask of [...this.asks.values()]) { this.finish('cancel', undefined, ask); }
    }

    /** @internal */
    finish(source: AskMdSource, button?: AskMdButton, ask: OpenAsk | undefined = [...this.asks.values()][0]): void {
        if (!ask || this.asks.get(ask.run ?? 'default') !== ask) { return; }
        this.release(ask, source === 'click' && button ? `clicked ${button.label}` : source === 'closed' ? 'the document was closed' : source === 'timeout' ? 'timed out' : 'cancelled (the prompt ended)');
        const deps = ask.deps;
        if (ask.timer !== undefined) { (deps.clearTimer ?? clearTimeout)(ask.timer); }
        // The flow goes on: an unchecked file goes, and its panel with it.
        let fileDeleted = false;
        let deleteError: string | undefined;
        if (!ask.keepFile) {
            try {
                if (source !== 'closed') { deps.closePanel(ask.panelId); }
                deps.deleteFile(ask.absPath);
                fileDeleted = true;
            } catch (e) {
                deleteError = (e as Error).message;
            }
        } else if (source !== 'closed') {
            deps.clearBar(ask.panelId, ask.bar.requestId, barNote(source, button));
        }
        const answer: Record<string, unknown> = {
            button: button ? button.id : null,
            keepFile: ask.keepFile,
        };
        if (button) { answer.label = button.label; }
        if (ask.decisionReopened) { answer.decisionReopened = true; }
        if (ask.decisionTaken !== undefined) { answer.decisionTaken = ask.decisionTaken; }
        if (source === 'timeout') { answer.timedOut = true; }
        if (source === 'closed') { answer.closed = true; }
        if (source === 'cancel') { answer.cancelled = true; }
        answer.fileDeleted = fileDeleted;
        if (deleteError) { answer.deleteError = deleteError; }
        answer.file = ask.file;
        answer.panelId = ask.panelId;
        journal(ask, source, button);
        ask.resolve(JSON.stringify(answer));
    }
}

function barNote(source: AskMdSource, button?: AskMdButton): string {
    switch (source) {
        case 'click': return `Answered: ${button?.label ?? ''}`;
        case 'timeout': return 'Timed out — the assistant goes on without an answer.';
        case 'cancel': return 'The question was cancelled.';
        default: return '';
    }
}

/** The question of an ask as the Q&A journal records it. */
function askedEntry(ask: OpenAsk): QuestionAskedEntry {
    const queueItemId = currentQueueItemId();
    return {
        tool: 'tomAi_askInMdBrowser',
        requestId: ask.bar.requestId,
        title: ask.bar.title,
        questions: [ask.file],
        choices: ask.bar.buttons.map((b) => b.label),
        askedAt: ask.askedAt,
        run: ask.run ?? 'default',
        ...(queueItemId ? { queueItemId } : {}),
    };
}

/** The ask's document as it is now (the Q&A trail keeps it; the file may be deleted later); undefined when it cannot be read. */
function askDocument(ask: OpenAsk): { path: string; text: string } | undefined {
    const read = ask.deps.readFile ?? ((p: string) => fs.readFileSync(p, 'utf8'));
    try { return { path: ask.file, text: read(ask.absPath) }; } catch { return undefined; }
}

/** The question goes to the Q&A journal as the panel opens (best effort). */
function journalAsked(ask: OpenAsk): void {
    if (!ask.deps.logAsked) { return; }
    const document = askDocument(ask);
    try { ask.deps.logAsked({ ...askedEntry(ask), ...(document ? { document } : {}) }); } catch { /* Diagnostics only — never cost the user the ask. */ }
}

/** The resolved ask to the Q&A journal; `outcome`: what the click set off (a review round finished, a gate decided). */
function journal(ask: OpenAsk, source: AskMdSource, button?: AskMdButton, outcome?: string): void {
    if (!ask.deps.log) { return; }
    const answers: Record<AskMdSource, string> = {
        click: button?.label ?? '',
        timeout: '_(timed out — nobody answered)_',
        closed: '_(panel closed without an answer)_',
        cancel: '_(cancelled)_',
    };
    const document = askDocument(ask);
    try {
        ask.deps.log({
            ...askedEntry(ask),
            answer: answers[source] + (ask.keepFile ? '' : ' (file not kept)'),
            source: source === 'click' ? (ask.clickedFrom ? `remote (${ask.clickedFrom})` : 'vscode') : source === 'closed' ? 'cancel' : source,
            answeredAt: (ask.deps.now ?? Date.now)(),
            ...(outcome ? { outcome } : {}),
            ...(document ? { document } : {}),
        });
    } catch {
        // Diagnostics only — never cost the user their answer.
    }
}

/** The window's one slot. */
export const mdBrowserAskSlot = new MdBrowserAskSlot();

export interface AskInMdBrowserInput {
    filePath: string;
    buttons?: AskMdButton[];
    /** Add the Finish review round button (only while the process is at a review, or the running step leads to one). */
    finishReviewRound?: boolean;
    /** Add the Back to the decision button (only while the process is at a decision). */
    reopenDecision?: boolean;
    /** Add the choices of the gate's decision (only while the running step is a gate, or at its decision). */
    gateDecision?: boolean;
    keepFile?: boolean;
    title?: string;
    timeoutMinutes?: number;
}

const err = (error: string): string => JSON.stringify({ error });

/** The asking quest, when the deps know it ('default' and empty are none). */
function questOf(deps: AskInMdBrowserDeps): string | undefined {
    try { const q = deps.quest?.(); return q && q !== 'default' ? q : undefined; } catch { return undefined; }
}

export async function askInMdBrowserImpl(
    deps: AskInMdBrowserDeps,
    input: AskInMdBrowserInput,
    slot: MdBrowserAskSlot = mdBrowserAskSlot,
): Promise<string> {
    if (!input.filePath) { return err('`filePath` is required.'); }
    if (!input.filePath.toLowerCase().endsWith('.md')) { return err(`The MD Browser shows .md files only: ${input.filePath}`); }
    const root = deps.workspaceRoot ?? '';
    const abs = path.isAbsolute(input.filePath) ? path.resolve(input.filePath) : resolveAgainstWsRoot(input.filePath, root);
    if (!root || !isInsideWorkspace(abs, root)) { return err(`Path is outside the workspace: ${input.filePath}`); }
    if (!deps.exists(abs)) { return err(`File not found: ${abs}`); }

    // The process run the asking turn works in (vscimpb81): one open ask per run, and the process
    // buttons check and move that run, whichever run the window shows (vscimpb89).
    const run = currentInteractionRun();
    const raw = Array.isArray(input.buttons) ? input.buttons : [];
    const buttons = raw.map((b) => ({ id: String(b?.id ?? '').trim(), label: String(b?.label ?? '').trim() }));
    const finishReview = input.finishReviewRound === true;
    if (finishReview) {
        if (buttons.some((b) => b.id === FINISH_REVIEW_BUTTON.id)) { return err('With `finishReviewRound` the button id `finish` is the Finish review round button; name yours otherwise.'); }
        if (!deps.finishReview) { return err('Finish review round is not available here.'); }
        const unavailable = deps.finishReview.unavailable(run);
        if (unavailable) { return err(`Finish review round cannot be offered: ${unavailable}. Open the document with tomAi_openInMdBrowser instead.`); }
        buttons.push({ ...FINISH_REVIEW_BUTTON });
    }
    const reopenDecision = input.reopenDecision === true;
    const decisionOptions = new Map<string, string>();
    if (reopenDecision) {
        if (buttons.some((b) => /^decide(-\d+)?$/.test(b.id))) { return err('With `reopenDecision` the button ids `decide` and `decide-<n>` are the decision\'s; name yours otherwise.'); }
        if (!deps.reopenDecision) { return err('Back to the decision is not available here.'); }
        const unavailable = deps.reopenDecision.unavailable(run);
        if (unavailable) { return err(`Back to the decision cannot be offered: ${unavailable}.`); }
        if (deps.reopenDecision.take) {
            (deps.reopenDecision.options?.(run) ?? []).forEach((label, i) => {
                const id = decisionOptionButtonId(i);
                buttons.push({ id, label });
                decisionOptions.set(id, label);
            });
        }
        buttons.push({ ...REOPEN_DECISION_BUTTON });
    }
    const gateDecision = input.gateDecision === true;
    const gateOptions = new Map<string, string>();
    if (gateDecision) {
        if (reopenDecision) { return err('`gateDecision` and `reopenDecision` both offer the decision\'s choices; set one.'); }
        if (buttons.some((b) => /^decide(-\d+)?$/.test(b.id))) { return err('With `gateDecision` the button ids `decide-<n>` are the decision\'s; name yours otherwise.'); }
        if (!deps.gateDecision) { return err('The gate decision is not available here.'); }
        const unavailable = deps.gateDecision.unavailable(run);
        if (unavailable) { return err(`The gate decision cannot be offered: ${unavailable}. Open the document with tomAi_openInMdBrowser instead; the user decides in the PROCESS view (Decide…).`); }
        deps.gateDecision.options(run).forEach((label, i) => {
            const id = decisionOptionButtonId(i);
            buttons.push({ id, label });
            gateOptions.set(id, label);
        });
        if (gateOptions.size === 0) { return err('The gate\'s decision offers no choices.'); }
    }
    if (buttons.length === 0) { return err('`buttons` must hold at least one `{id, label}` (or set `finishReviewRound` / `reopenDecision` / `gateDecision`).'); }
    if (buttons.length > MAX_ASK_MD_BUTTONS) { return err(`Too many buttons (${buttons.length}); the maximum is ${MAX_ASK_MD_BUTTONS}.`); }
    if (buttons.some((b) => !b.id || !b.label)) { return err('Every button needs a non-empty `id` and `label`.'); }
    if (new Set(buttons.map((b) => b.id)).size !== buttons.length) { return err('Button ids must be unique.'); }

    // One open ask per process run (vscimpb81): another run's ask does not stand in the way.
    if (slot.hasOpen(run)) {
        return err(`An askInMdBrowser request of run "${run}" is already open — one per process run; wait for its answer before asking again.`);
    }

    const now = deps.now ?? Date.now;
    const askedAt = now();
    const timeoutMs = resolveAskTimeoutMs(deps.ceilingMinutes?.(), input.timeoutMinutes);
    const rel = path.relative(root, abs);
    const file = rel.split(path.sep).join('/');
    const bar: AskMdBar = {
        requestId: (deps.genId ?? (() => `mdask_${askedAt}_${Math.random().toString(36).slice(2, 8)}`))(),
        title: input.title?.trim() || undefined,
        buttons,
        keepFile: input.keepFile !== false,
        timeoutAt: timeoutMs ? askedAt + timeoutMs : undefined,
    };

    // Open as a wait for the user until a button (or the timeout) answers it.
    return whileWaitingForUser('mdBrowser', () => new Promise<string>((resolve) => {
        const ask: OpenAsk = {
            bar, panelId: '', absPath: abs, file, keepFile: bar.keepFile, askedAt, timer: undefined, deps, resolve, run,
            ...(finishReview ? { finishReview: (opts?: { remote?: boolean }) => deps.finishReview!.run(run, opts) } : {}),
            ...(reopenDecision ? { reopenDecision: () => deps.reopenDecision!.run(run), decisionLabels: () => deps.reopenDecision?.options?.(run) ?? [] } : {}),
            ...(decisionOptions.size && deps.reopenDecision?.take ? { decisionOptions, takeDecision: (label: string) => deps.reopenDecision!.take!(label, run) } : {}),
            ...(gateOptions.size ? { gateOptions, takeGate: (label: string) => deps.gateDecision!.take(label, run) } : {}),
        };
        // In the slot before the panel opens, so a fast answer finds it.
        slot.begin(ask);
        let panelId: string | undefined;
        try {
            panelId = deps.openWithBar(abs, bar);
        } catch (e) {
            slot.abandon(ask);
            resolve(err(`Could not open the MD Browser on ${abs}: ${(e as Error).message}`));
            return;
        }
        if (!panelId) {
            slot.abandon(ask);
            resolve(err(`Could not open the MD Browser on ${abs}.`));
            return;
        }
        ask.panelId = panelId;
        journalAsked(ask);
        // Listed in the Q&A editor's Questions tab, with a button that brings its MD Browser forward.
        const queueItemId = currentQueueItemId();
        ask.removeInteraction = userInteractions.add({
            id: bar.requestId,
            kind: 'mdBrowser',
            run,
            ...(queueItemId ? { queueItemId } : {}),
            createdAt: askedAt,
            title: bar.title ?? file,
            data: {
                file, title: bar.title, panelId, requestId: bar.requestId, buttons: bar.buttons, keepFile: bar.keepFile,
                // A remote page shows the deadline and the asking quest (the idea remote_control, part-mdbrowser).
                ...(bar.timeoutAt ? { timeoutAt: bar.timeoutAt } : {}),
                ...(questOf(deps) ? { quest: questOf(deps) } : {}),
            },
            // The Q&A editor's Show it reveals the document; the queue item's ask panel clicks a button
            // (`{type: 'mdButton', buttonId, keepFile?}`) exactly as the bar in the MD Browser does (vscimpb173).
            respond: (r) => {
                if (r?.type === 'mdButton') {
                    // `from`: the device of a phone's click (opens no modal here).
                    slot.click(bar.requestId, String(r.buttonId ?? ''), typeof r.keepFile === 'boolean' ? r.keepFile : ask.keepFile, typeof r.from === 'string' && r.from ? { remote: r.from } : {});
                    return;
                }
                try { deps.revealPanel?.(panelId); } catch { /* the panel is gone */ }
            },
        });
        if (timeoutMs) {
            ask.timer = (deps.setTimer ?? ((ms, cb) => setTimeout(cb, ms)))(timeoutMs, () => slot.finish('timeout', undefined, ask));
        }
    }));
}

export const ASK_IN_MD_BROWSER_DESCRIPTION =
    'Ask the user through a document: `filePath` (a .md file in the workspace) opens in the MD Browser with ' +
    '`buttons` (`[{id, label}]`, up to 8) and a *Keep this file* checkbox (`keepFile`, default on). Write the ' +
    'document first, then ask. BLOCKING like tomAi_askUser; one open ask per process run; no deadline unless ' +
    '`timeoutMinutes`. Answers `{button, label, keepFile, fileDeleted, file, panelId}` (`button` null with ' +
    '`timedOut`, `closed` or `cancelled`). Process buttons — the extension moves the process, you move nothing: ' +
    '`finishReviewRound: true` (at a review, or when the running step leads to one) adds Finish review round ' +
    '(`finish`: confirms the review, moves on; `review`, `summary`); `reopenDecision: true` (at a decision) adds ' +
    'its choices (`decide-<n>`, `decisionTaken`) and Back to the decision (`decide`); `gateDecision: true` (in a ' +
    'gate\'s prompt) adds the choices of the decision after the gate (`decide-<n>`: a click ends the gate\'s step ' +
    'and takes it as Decide… does; `decisionTaken`, `gate`, `summary`). An unchecked file is deleted, and its ' +
    'panel closed, as the flow goes on; else the panel stays with the answer in place of the bar. The question ' +
    'and its answer are logged to the quest\'s Q&A journal.';

export const ASK_IN_MD_BROWSER_TOOL: SharedToolDefinition<AskInMdBrowserInput> = {
    name: 'tomAi_askInMdBrowser',
    displayName: 'Ask in MD Browser',
    description: ASK_IN_MD_BROWSER_DESCRIPTION,
    tags: ['user', 'interactive', 'md-browser', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['filePath'],
        properties: {
            filePath: { type: 'string', description: 'The .md file to show, workspace-relative or absolute (inside the workspace).' },
            buttons: {
                type: 'array',
                description: `Up to ${MAX_ASK_MD_BUTTONS} buttons for the top area, in order (the Finish review round button counts too); at least one unless \`finishReviewRound\`.`,
                maxItems: MAX_ASK_MD_BUTTONS,
                items: {
                    type: 'object',
                    required: ['id', 'label'],
                    properties: {
                        id: { type: 'string', description: 'What the answer reports when it is clicked.' },
                        label: { type: 'string', description: 'The button text.' },
                    },
                },
            },
            keepFile: { type: 'boolean', description: 'The *Keep this file* checkbox\'s initial state. Default true.' },
            finishReviewRound: { type: 'boolean', description: 'Add the Finish review round button (id `finish`); only at a review. `buttons` may then be left out.' },
            reopenDecision: { type: 'boolean', description: 'Add the decision\'s choices (ids `decide-<n>`; a click takes it) and the Back to the decision button (id `decide`); only at a process decision. `buttons` may then be left out.' },
            gateDecision: { type: 'boolean', description: 'In a gate\'s prompt: add the choices of the decision after the gate (ids `decide-<n>`); a click ends the gate\'s step and takes the choice as Decide… does. Only while the running step is a gate (or at its decision); not with `reopenDecision`. `buttons` may then be left out.' },
            title: { type: 'string', description: 'A line shown beside the buttons.' },
            timeoutMinutes: {
                type: 'number',
                description: 'Optional. Give up after this many minutes (answer `timedOut: true`). Omit to wait indefinitely; the user\'s maximum wait still caps it.',
            },
        },
    },
    execute: async () => '{"error":"execute() must be installed by tool-executors.ts"}',
};
