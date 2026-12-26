/**
 * The process buttons a paired phone presses in the run's window (the idea remote_control, part-mdbrowser): the
 * window requests `takeProcessDecision {run, label}` and `finishReviewRound {run}` (services/windowRequests.ts), as
 * the window carries them out and answers them.
 *
 * - **takeProcessDecision**: the decision's option taken as Decide… takes it — refused when the run is at no decision
 *   or the decision does not offer the option; the reply names where the process is then.
 * - **finishReviewRound**: Finish review round on a run waiting at a review (with or without an open ask) — refused
 *   when it cannot be offered; a decision after the review is left open (no dialog in the window: Decisions
 *   DP-part-mdbrowser-2) and its run, position and choices come back in the reply's `data.decision`.
 *
 * vscode-free: the process store's reads and moves come in as {@link RemoteProcessDeps}
 * (services/processActionService.ts wires them).
 */

import { finishReviewSummary, type FinishReviewOutcome } from './finishReviewRound';

/** A request's outcome: its line, and the decision left open in `data.decision` (a window request's reply). */
export interface RemoteProcessOutcome {
    ok: boolean;
    detail?: string;
    error?: string;
    data?: Record<string, unknown>;
}

/** What the two requests read and move. */
export interface RemoteProcessDeps {
    /** Why the run is at no decision now (undefined: it is). */
    decisionUnavailable(run: string): string | undefined;
    /** The decision's options, as Decide… shows them. */
    decisionOptions(run: string): string[];
    /** Take option `label` (no notice in the window: the phone hears the outcome). */
    takeDecision(label: string, run: string): Promise<{ ok: true } | { ok: false; error: string }>;
    /** Where the run's process is, for people. */
    where(run: string): string;
    /** Why Finish review round cannot be offered now (undefined: it can). */
    reviewUnavailable(run: string): string | undefined;
    /** Finish review round as a phone's click: a decision after it is left open. */
    finishReview(run: string): Promise<FinishReviewOutcome>;
}

/** `takeProcessDecision {run, label}` carried out. */
export async function takeProcessDecisionRequest(deps: RemoteProcessDeps, run: string, label: string): Promise<RemoteProcessOutcome> {
    const unavailable = deps.decisionUnavailable(run);
    if (unavailable) { return { ok: false, error: unavailable }; }
    if (!deps.decisionOptions(run).includes(label)) { return { ok: false, error: `the decision does not offer "${label}"` }; }
    const taken = await deps.takeDecision(label, run);
    if (!taken.ok) { return { ok: false, error: taken.error }; }
    const where = deps.where(run);
    return { ok: true, detail: `Decided: ${label}${where ? `; the process is at ${where}` : ''}.` };
}

/** `finishReviewRound {run}` carried out: the summary, and a decision left open in `data.decision`. */
export async function finishReviewRoundRequest(deps: RemoteProcessDeps, run: string): Promise<RemoteProcessOutcome> {
    const unavailable = deps.reviewUnavailable(run);
    if (unavailable) { return { ok: false, error: unavailable }; }
    const outcome = await deps.finishReview(run);
    if (!outcome.ok) { return { ok: false, error: finishReviewSummary(outcome) }; }
    return {
        ok: true,
        detail: finishReviewSummary(outcome),
        ...(outcome.open ? { data: { decision: { run, where: outcome.where, options: outcome.options ?? [] } } } : {}),
    };
}
