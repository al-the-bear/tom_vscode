/**
 * The todo `decisions` model — the list of things the user has to decide
 * before a todo can be started.
 *
 * A todo that is waiting on one of these carries the stored `decision-needed`
 * status. Answering a decision never changes the status: the todo leaves
 * `decision-needed` only when the user sets another status, presses the Q and A
 * editor's Answer done (`releaseDecisions`, {@link releasedStatus}) or an agent
 * sets one (pefix1). The Q&A page's Decisions tab
 * renders the decisions of the live and archived todos, and answers an open
 * one in place.
 *
 * This module is the gate between hand-written YAML and every reader (the
 * panel, the Q&A page, the MCP tools). Its one hard guarantee is that
 * **every decision it returns has a non-empty `summary`** — the collapsed UI
 * row shows nothing else, and an unlabelled row the user cannot identify is
 * worse than no row at all.
 *
 * Deliberately free of `vscode` imports so it can be unit-tested under
 * `node --test`.
 */

import { parseEntryActions, type EntryAction } from './entryActions';

/** One thing the user has to decide before the todo can start. */
export interface TodoDecision {
    /** One-line label — what has to be decided. Always present, never blank. */
    summary: string;
    /** The full question, context and options. */
    decision_needed?: string;
    /** What the user decided. Absent until the decision is made. */
    decision?: string;
    /**
     * Buttons on the decision in the Q&A editor's Decisions tab (qaactions1, utils/entryActions.ts): an `answer` one
     * writes its label as the decision; the others act as on every entry.
     */
    actions?: EntryAction[];
}

/** Longest derived summary we keep, so the collapsed row stays one line. */
const MAX_DERIVED_SUMMARY = 120;

/** Trimmed text, or `undefined` when there is nothing to say. */
function text(value: unknown): string | undefined {
    if (typeof value !== 'string') { return undefined; }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Label a decision that came without a summary, using the first line of its
 * `decision_needed`. Truncated because the collapsed row is one line — the
 * full text stays untouched in `decision_needed`.
 */
function deriveSummary(decisionNeeded: string): string {
    const firstLine = decisionNeeded.split('\n')[0].trim();
    return firstLine.length > MAX_DERIVED_SUMMARY
        ? `${firstLine.slice(0, MAX_DERIVED_SUMMARY)}…`
        : firstLine;
}

/** Normalise one raw entry, or `undefined` when it has nothing to say. */
function normaliseOne(raw: unknown): TodoDecision | undefined {
    // A bare string is shorthand for a summary-only decision.
    if (typeof raw === 'string') {
        const summary = text(raw);
        return summary ? { summary } : undefined;
    }
    if (!raw || typeof raw !== 'object') { return undefined; }

    const source = raw as { summary?: unknown; decision_needed?: unknown; decision?: unknown; actions?: unknown };
    const decisionNeeded = text(source.decision_needed);
    // An explicit summary is the user's own label — never second-guess it.
    const summary = text(source.summary)
        ?? (decisionNeeded ? deriveSummary(decisionNeeded) : undefined);
    if (!summary) { return undefined; }

    const out: TodoDecision = { summary };
    if (decisionNeeded) { out.decision_needed = decisionNeeded; }
    const decision = text(source.decision);
    if (decision) { out.decision = decision; }
    // A list that does not read is left out whole (the tools refuse one before it is written, decisionActionsError).
    const actions = parseEntryActions(source.actions);
    if ('actions' in actions && actions.actions.length) { out.actions = actions.actions; }
    return out;
}

/** Why the `actions` of a `decisions` list do not read (naming the decision), or undefined (qaactions1). */
export function decisionActionsError(raw: unknown): string | undefined {
    if (!Array.isArray(raw)) { return undefined; }
    for (const [i, d] of raw.entries()) {
        if (!d || typeof d !== 'object' || (d as { actions?: unknown }).actions === undefined) { continue; }
        const parsed = parseEntryActions((d as { actions?: unknown }).actions);
        if ('error' in parsed) { return `decisions[${i}].actions: ${parsed.error}.`; }
    }
    return undefined;
}

/**
 * Normalise the `decisions` value of a todo as it came off disk.
 *
 * Returns `undefined` — never `[]` — when there is nothing to show, so a todo
 * without decisions does not grow a `decisions: []` key on the next write.
 * Junk entries are dropped individually rather than failing the whole list; a
 * hand-edited YAML file should not lose its good rows to one bad one.
 */
export function normaliseTodoDecisions(raw: unknown): TodoDecision[] | undefined {
    if (!Array.isArray(raw)) { return undefined; }
    const out: TodoDecision[] = [];
    for (const entry of raw) {
        const decision = normaliseOne(entry);
        if (decision) { out.push(decision); }
    }
    return out.length > 0 ? out : undefined;
}

/** True once the user has recorded what they decided. */
export function isDecisionResolved(decision: TodoDecision): boolean {
    return text(decision.decision) !== undefined;
}

/** True when at least one decision is still waiting on the user. */
export function hasUnresolvedDecisions(decisions: TodoDecision[] | undefined): boolean {
    return Array.isArray(decisions) && decisions.some((d) => !isDecisionResolved(d));
}

/** The option letters a decision text offers: `(a)`, `(b)` … in order of first appearance, lower case. */
export function decisionOptionLetters(text: string | undefined): string[] {
    const out: string[] = [];
    for (const m of (text ?? '').matchAll(/(?:^|[\s*_])\(([a-z])\)/gim)) {
        const letter = m[1].toLowerCase();
        if (!out.includes(letter)) { out.push(letter); }
    }
    return out;
}

/**
 * The decisions of a todo with decision `index`'s answer set to `text`
 * (trimmed; empty clears it): the whole list, and nothing else — writing an
 * answer never changes the todo's status (pefix1; the Q and A editor's
 * Decisions tab writes as the user types). Undefined for an unknown index.
 */
export function setDecisionText(raw: unknown, index: number, text: string): TodoDecision[] | undefined {
    const decisions = normaliseTodoDecisions(raw);
    if (!decisions || !Number.isInteger(index) || index < 0 || index >= decisions.length) { return undefined; }
    const answer = text.trim();
    return decisions.map((d, i) => {
        if (i !== index) { return d; }
        const { decision: _old, ...rest } = d;
        return answer ? { ...rest, decision: answer } : rest;
    });
}

/**
 * The status a todo leaves `decision-needed` for by hand (Answer done,
 * `releaseDecisions`): `group` for a group todo (it has `comprised_of`
 * members), else `not-started`.
 */
export function releasedStatus(todo: { comprised_of?: unknown }): 'group' | 'not-started' {
    return Array.isArray(todo.comprised_of) && todo.comprised_of.length > 0 ? 'group' : 'not-started';
}

/** The statuses a todo goes from into `decision-needed` by itself when it gets an open decision. */
const INTO_DECISION_NEEDED: ReadonlySet<string> = new Set(['not-started', 'in-progress']);

/** How many decisions of a list (in any form the todo files hold) are still open. */
export function openDecisionCount(raw: unknown): number {
    return (normaliseTodoDecisions(raw) ?? []).filter((d) => !isDecisionResolved(d)).length;
}

/**
 * The status a todo is filed with (pefix1): `decision-needed` when it carries an
 * open decision and was given no status or `not-started` / `in-progress`; else
 * the status it was given. Blocked, group and closed todos keep theirs — an
 * unblocked todo with an open decision becomes `decision-needed` then
 * (todoBlockingCascade).
 */
export function filedStatus(status: string | undefined, decisions: unknown): string | undefined {
    if (status !== undefined && !INTO_DECISION_NEEDED.has(status)) { return status; }
    return openDecisionCount(decisions) > 0 ? 'decision-needed' : status;
}

/**
 * The status an update moves a todo into by itself (pefix1): `decision-needed`
 * when the update writes `decisions` with more open entries than the todo had,
 * names no status of its own, and the todo is `not-started` / `in-progress`.
 * Undefined otherwise — in particular answering a decision (fewer open entries)
 * never changes the status; the todo leaves `decision-needed` only by an
 * explicit status or `releaseDecisions`.
 */
export function statusForNewOpenDecision(
    before: { status?: unknown; decisions?: unknown },
    updates: { status?: unknown; decisions?: unknown },
): 'decision-needed' | undefined {
    if (updates.status !== undefined || updates.decisions === undefined) { return undefined; }
    if (!INTO_DECISION_NEEDED.has(String(before.status ?? 'not-started'))) { return undefined; }
    return openDecisionCount(updates.decisions) > openDecisionCount(before.decisions) ? 'decision-needed' : undefined;
}

/** What answering decisions of a todo writes: the whole `decisions` list (never the status). */
export interface DecisionAnswerUpdate {
    decisions: TodoDecision[];
}

/**
 * Answer decision `index` of a todo with `answer` (trimmed; the option letter
 * first when the user picked one, `(b) because …`): the decisions with that
 * entry's `decision` set. The status is not touched — answering the last open
 * decision leaves a `decision-needed` todo where it is (pefix1). Undefined for
 * an unknown index or an empty answer.
 */
export function answerTodoDecision(
    raw: unknown,
    index: number,
    answer: string,
): DecisionAnswerUpdate | undefined {
    const decisions = normaliseTodoDecisions(raw);
    const text = answer.trim();
    if (!decisions || !text || !Number.isInteger(index) || index < 0 || index >= decisions.length) { return undefined; }
    return { decisions: decisions.map((d, i) => (i === index ? { ...d, decision: text } : d)) };
}

/**
 * Answer several decisions of a todo at once (USER NOTIFICATIONS' inline
 * answer): `answers` maps a decision's index to its answer; empty answers are
 * skipped. As {@link answerTodoDecision}: the whole list, never the status.
 * Undefined when nothing was answered (no answer, or every index unknown).
 */
export function answerTodoDecisions(
    raw: unknown,
    answers: Readonly<Record<number, string>>,
): DecisionAnswerUpdate | undefined {
    let decisions = normaliseTodoDecisions(raw);
    if (!decisions) { return undefined; }
    let changed = false;
    for (const [key, answer] of Object.entries(answers)) {
        const next = answerTodoDecision(decisions, Number(key), answer);
        if (next) { decisions = next.decisions; changed = true; }
    }
    if (!changed) { return undefined; }
    return { decisions };
}
