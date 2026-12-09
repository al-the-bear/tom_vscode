/**
 * The judge (collab_execution part categories, 03_cex6): an agent passes or fails a gate that is not marked for the
 * user (`decidedBy: agent`, the default).
 *
 * - `${gate-decision}` at the end of a gate's prompt is, for a gate the user decides, the Gate decision Assist prompt
 *   (the result shown with the decision's buttons); for an agent-decided gate the Gate result Assist prompt (write the
 *   result, end the turn without asking) — {@link gateDecisionUse}.
 * - When the gate's Proceed run has ended (its process-move marker would move), the queue inserts a **judge item**
 *   into that run, before the marker (services/gateJudgeLive.ts): role `quality_assurance`, a per-prompt session based
 *   on the quest's informed session `default@quest-keeper` (so it waits like every item based on it), the Judge the
 *   gate Assist prompt.
 * - The judge calls `tomAi_decideGate {choice, reason, resultFile}` ({@link decideGateImpl}): the click path of the
 *   gate decision (services/gateDecision.ts takeGateDecision), the reasoning appended to the result document, a line
 *   to the Q and A journal and an info entry to USER NOTIFICATIONS.
 * - A judge that fails, or ends without deciding, leaves the decision to the user: the marker moves as without a
 *   judge and the process waits at the decision.
 *
 * vscode-free: the store, the queue and the files come in as {@link DecideGateDeps}.
 */

import { deciderOf, findPhase, type ProcessDefinition, type ProcessGate, type ProcessState } from '../utils/processDefinition';

/** The judge's role (`_ai/roles/quality_assurance/`). */
export const JUDGE_ROLE = 'quality_assurance';
/** The judge's session name before its run: `judge@<run>`, per prompt, based on {@link JUDGE_SESSION_BASE}. */
export const JUDGE_SESSION = 'judge';
/** The informed session the judge's session is based on (services/questKeeper.ts KEEPER_SESSION). */
export const JUDGE_SESSION_BASE = 'default@quest-keeper';

/** The judge's session in run `run`. */
export function judgeSessionName(run: string | undefined): string {
    return `${JUDGE_SESSION}@${run || 'default'}`;
}

/** The gate of the phase `state` is in, when `state` is at that gate's step. */
export function gateAt(def: ProcessDefinition | null | undefined, state: ProcessState): ProcessGate | undefined {
    if (!def) { return undefined; }
    const phase = findPhase(def, state.phase);
    return phase?.gate && state.step === phase.gate.id ? phase.gate : undefined;
}

/** The Assist prompt `${gate-decision}` expands to at `state`: the user's buttons, or the agent's result only. */
export function gateDecisionUse(def: ProcessDefinition | null | undefined, state: ProcessState): 'gateDecision' | 'gateDecisionAgent' {
    const gate = gateAt(def, state);
    return gate && deciderOf(gate) === 'agent' ? 'gateDecisionAgent' : 'gateDecision';
}

/** The gate a judge decides when a Proceed run queued at `state` has ended: an agent-decided gate, else none. */
export function judgedGate(def: ProcessDefinition | null | undefined, state: ProcessState): ProcessGate | undefined {
    if (state.decision || state.completed) { return undefined; }
    const gate = gateAt(def, state);
    return gate && deciderOf(gate) === 'agent' ? gate : undefined;
}

/** The checklist the judge reads: the gate's prompt and description. */
export function gateChecklist(gate: ProcessGate): string {
    const parts = [gate.prompt?.trim(), gate.description?.trim()].filter((x): x is string => !!x);
    return parts.length ? parts.join('\n\n') : '(the gate names none: judge from its result document)';
}

/** A time as the decision heading writes it: local `YYYY-MM-DD HH:MM`. */
function timeText(at: Date): string {
    const two = (n: number): string => String(n).padStart(2, '0');
    return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
}

/** The section the judge's decision appends to the result document. */
export function decisionSection(choice: string, reason: string, at: Date): string {
    return ['', `## Decision (${JUDGE_ROLE}, ${timeText(at)})`, '', `**Choice:** ${choice}`, '', `**Reason:** ${reason.trim()}`, ''].join('\n');
}

/** The Q and A journal entry of a judge's decision. */
export function judgeJournalEntry(o: { gate: string; process: string; choice: string; reason: string; run: string; resultFile?: string; at: Date }): string {
    return [
        `## ${o.at.toISOString()} — gate judged: ${o.choice}`,
        '',
        `- **Gate:** ${o.process} › ${o.gate}`,
        `- **By:** the judge (${JUDGE_ROLE})`,
        `- **Reason:** ${o.reason.trim()}`,
        ...(o.resultFile ? [`- **Result:** ${o.resultFile}`] : []),
        ...(o.run && o.run !== 'default' ? [`- **Run:** ${o.run}`] : []),
        '',
    ].join('\n');
}

export interface DecideGateInput {
    /** One of the decision's choices, as gateDecisionOptions answers them. */
    choice?: string;
    /** Why, in a few sentences. */
    reason?: string;
    /** The gate's result document (workspace-relative): the decision is appended to it. */
    resultFile?: string;
}

/** What tomAi_decideGate needs. */
export interface DecideGateDeps {
    /** The queue item the calling turn runs as: its run and, for a judge, the marker it judges. */
    caller(): { id: string; run?: string; gateJudge?: { markerId: string } } | undefined;
    /** The run's definition and position. */
    position(run: string): { def: ProcessDefinition | null; state: ProcessState; where: string } | undefined;
    /** Why the gate decision cannot be offered in `run`; undefined when it can. */
    unavailable(run: string): string | undefined;
    /** The choices of the gate's decision in `run`. */
    options(run: string): string[];
    /** Take the choice as the click does (services/gateDecision.ts takeGateDecision). */
    take(choice: string, run: string): Promise<{ ok: true; decided: string; gate: string; where: string } | { ok: false; error: string }>;
    /** Append `text` to the workspace file `file`; answers an error when it is not there or outside the workspace. */
    append(file: string, text: string): { ok: true } | { ok: false; error: string };
    /** A line to the quest's Q and A journal (its Decisions tab). */
    journal(entry: string, run: string): void;
    /** An info entry in USER NOTIFICATIONS. */
    notify(title: string, message: string): void;
    now(): Date;
}

/** tomAi_decideGate: the judge's decision. Answers JSON. */
export async function decideGateImpl(deps: DecideGateDeps, input: DecideGateInput): Promise<string> {
    const refuse = (error: string): string => JSON.stringify({ ok: false, error });
    const choice = typeof input.choice === 'string' ? input.choice.trim() : '';
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (!choice) { return refuse('`choice` is required: one of the choices of the decision after the gate.'); }
    if (!reason) { return refuse('`reason` is required: why, in a few sentences.'); }
    // Only the decision's deputy decides it: the judge item queued for the gate (the coordinator's and the quest
    // keeper's runs come with the deputies of 07_cex4). caf's supervisor and any other turn are refused.
    const caller = deps.caller();
    if (!caller?.gateJudge) { return refuse('only the decision\'s deputy decides a gate: the judge item queued for it (role quality_assurance)'); }
    const run = caller.run || 'default';
    const at = deps.position(run);
    const gate = at && (gateAt(at.def, at.state));
    if (!at || !gate) { return refuse(`run ${run} is not at a gate`); }
    if (deciderOf(gate) === 'user') { return refuse(`the gate ${at.where} is the user's (decidedBy: user): no agent decides it`); }
    const unavailable = deps.unavailable(run);
    if (unavailable) { return refuse(`no open decision at the gate: ${unavailable}`); }
    const options = deps.options(run);
    if (!options.includes(choice)) { return refuse(`the decision does not offer "${choice}"; its choices: ${options.map((o) => `"${o}"`).join(', ')}`); }
    const where = at.where;
    const process = at.def?.id ?? '';
    const taken = await deps.take(choice, run);
    if (!taken.ok) { return refuse(`the decision could not be taken: ${taken.error}`); }
    const now = deps.now();
    const appended = input.resultFile ? deps.append(input.resultFile, decisionSection(choice, reason, now)) : undefined;
    deps.journal(judgeJournalEntry({ gate: where, process, choice, reason, run, ...(input.resultFile ? { resultFile: input.resultFile } : {}), at: now }), run);
    deps.notify(`Gate judged: ${where}`, `${choice} — ${reason}${run !== 'default' ? ` (run ${run})` : ''}`);
    return JSON.stringify({
        ok: true, decided: taken.decided, gate: taken.gate, where: taken.where,
        ...(appended ? (appended.ok ? { appendedTo: input.resultFile } : { appendError: appended.error }) : {}),
    });
}
