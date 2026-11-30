/**
 * Answering right in a USER NOTIFICATIONS row (vscimpb182), from any window on
 * this machine:
 *
 * - **an ask** (a question, a picker): {@link rowAskView} gives what the row
 *   shows — the ask as its window publishes it (this window's open
 *   interactions or QuickPicks; another window's from its published asks,
 *   services/windowRequests.ts) — and {@link answerRowAsk} answers it with the
 *   message the user-input panel would post: here directly
 *   ({@link answerAskHere}), in another window as an `answerAsk` request under
 *   the real id, which that window carries out the same way. A kind the row
 *   cannot show (an approval, a plan, a QuickPick of another window) has no
 *   view: the row's Answer opens the stand-in as before;
 * - **a todo's decisions**: {@link rowDecisions} lists the todo's open
 *   decisions (question, option letters) and {@link answerRowDecisions} writes
 *   the answers (the whole list; the status out of `decision-needed` once
 *   every decision is answered), for a todo of any quest of this `_ai`;
 * - **an MD Browser ask of another window**: {@link revealRowMdAsk} sends the
 *   window a `revealAsk` request, which brings the ask's panel forward there
 *   (the window itself is brought to the front by opening its workspace).
 *
 * vscode-free.
 */

import { userInteractions, type InteractionView, type UserInteractions } from './userInteractions';
import { livePicker, type LivePicker, type PickerResponse } from './livePickers';
import { readWindowInteractions, sendWindowRequest } from './windowRequests';
import { answerTodoDecisions, decisionOptionLetters, isDecisionResolved, normaliseTodoDecisions } from '../utils/todoDecisions';
import type { UserNotificationRow } from '../utils/userNotifications';

/** The kinds a row answers inline. */
const INLINE_KINDS = new Set(['question', 'picker']);

/** An ask as a row shows it: as the queue editor's ask panel renders it (media/shared/queueEntryRenderFunctions.js). */
export interface RowAskView {
    id: string;
    kind: 'question' | 'picker';
    title: string;
    data: Record<string, unknown>;
}

function pickerView(p: LivePicker): RowAskView {
    return {
        id: p.id,
        kind: 'picker',
        title: p.title ?? p.prompt ?? 'Pick',
        data: { ...(p.title ? { title: p.title } : {}), ...(p.prompt ? { prompt: p.prompt } : {}), items: p.items, canPickMany: p.canPickMany },
    };
}

function interactionView(v: Pick<InteractionView, 'id' | 'kind' | 'title' | 'data'>): RowAskView | undefined {
    return INLINE_KINDS.has(v.kind) ? { id: v.id, kind: v.kind as RowAskView['kind'], title: v.title, data: v.data ?? {} } : undefined;
}

/** Where the ask lookups read from (tests replace them). */
export interface InlineAskSources {
    interactions: Pick<UserInteractions, 'get'>;
    picker: (id: string) => LivePicker | undefined;
    windowAsks: (windowId: string) => InteractionView[];
    send: typeof sendWindowRequest;
}

const live: InlineAskSources = { interactions: userInteractions, picker: livePicker, windowAsks: readWindowInteractions, send: sendWindowRequest };

/** The ask of open row `row` the row can show and answer, or undefined (another kind, closed, unknown). */
export function rowAskView(row: Pick<UserNotificationRow, 'state' | 'key' | 'windowId'>, me: string, src: InlineAskSources = live): RowAskView | undefined {
    if (row.state !== 'open' || !row.key) { return undefined; }
    if (row.windowId === me) {
        const shown = src.picker(row.key);
        if (shown) { return pickerView(shown); }
        const i = src.interactions.get(row.key);
        return i && !i.proxyOf ? interactionView(i) : undefined;
    }
    const v = src.windowAsks(row.windowId).find((x) => x.id === row.key);
    return v ? interactionView(v) : undefined;
}

/**
 * Answer ask `id` of this window with `response` (the user-input panel's
 * message for its kind): a QuickPick on screen through its picker, else the
 * open interaction. False when it is no longer open.
 */
export function answerAskHere(
    id: string,
    response: Record<string, unknown>,
    interactions: Pick<UserInteractions, 'get'> = userInteractions,
    picker: (id: string) => LivePicker | undefined = livePicker,
): boolean {
    const shown = picker(id);
    if (shown) {
        shown.answer(response as PickerResponse);
        return true;
    }
    const interaction = interactions.get(id);
    if (!interaction?.respond) { return false; }
    interaction.respond(response);
    return true;
}

/** Answer the ask of row `row` with `response`: here, or in its window through the request channel. */
export function answerRowAsk(
    row: Pick<UserNotificationRow, 'state' | 'key' | 'windowId' | 'quest'>,
    response: Record<string, unknown>,
    me: string,
    src: InlineAskSources = live,
): { ok: true; message: string } | { ok: false; message: string } {
    if (row.state !== 'open' || !row.key) { return { ok: false, message: 'This ask is no longer open.' }; }
    // The panel's message names the ask by its real id, whatever the view posted.
    const message = { ...response, requestId: row.key, id: row.key };
    if (row.windowId === me) {
        return answerAskHere(row.key, message, src.interactions, src.picker)
            ? { ok: true, message: 'Answered.' }
            : { ok: false, message: 'This ask is no longer open; your answer was not sent.' };
    }
    return src.send(row.windowId, { type: 'answerAsk', id: row.key, response: message })
        ? { ok: true, message: `Answer sent to its window (${row.quest || row.windowId}).` }
        : { ok: false, message: 'The answer could not be sent to its window.' };
}

/** Ask the window of MD Browser ask row `row` to bring the ask's panel forward. */
export function revealRowMdAsk(row: Pick<UserNotificationRow, 'key' | 'windowId'>, src: Pick<InlineAskSources, 'send'> = live): boolean {
    return !!row.key && src.send(row.windowId, { type: 'revealAsk', id: row.key });
}

/** One open decision of a todo, as a decision row shows it. */
export interface RowDecision {
    /** Its index in the todo's `decisions`. */
    index: number;
    summary: string;
    question: string;
    /** The option letters its question offers, `(a)`, `(b)` … */
    options: string[];
}

/** A todo store: read a todo, write fields. */
export interface TodoAccess {
    find(quest: string, id: string): { status?: string; decisions?: unknown } | undefined;
    update(quest: string, id: string, fields: Record<string, unknown>): unknown;
}

/** The open decisions of decision row `row`'s todo; [] when it has none (or is gone). */
export function rowDecisions(row: Pick<UserNotificationRow, 'todo'>, todos: TodoAccess): RowDecision[] {
    if (!row.todo) { return []; }
    const todo = todos.find(row.todo.quest, row.todo.id);
    const decisions = normaliseTodoDecisions(todo?.decisions) ?? [];
    return decisions
        .map((d, index) => ({ d, index }))
        .filter(({ d }) => !isDecisionResolved(d))
        .map(({ d, index }) => ({ index, summary: d.summary, question: d.decision_needed ?? d.summary, options: decisionOptionLetters(d.decision_needed) }));
}

/**
 * Write the answers of decision row `row` (`answers`: decision index → text,
 * the option letter first when one was picked): the todo's whole `decisions`
 * list, and `not-started` once a `decision-needed` todo has no open decision.
 */
export function answerRowDecisions(
    row: Pick<UserNotificationRow, 'todo'>,
    answers: Readonly<Record<number, string>>,
    todos: TodoAccess,
): { ok: true; message: string; status?: string } | { ok: false; message: string } {
    if (!row.todo) { return { ok: false, message: 'This row is not about a todo.' }; }
    const { quest, id } = row.todo;
    const todo = todos.find(quest, id);
    if (!todo) { return { ok: false, message: `Todo ${quest}/${id} was not found.` }; }
    const update = answerTodoDecisions(todo.decisions, todo.status, answers);
    if (!update) { return { ok: false, message: 'Nothing to write: answer at least one decision.' }; }
    if (!todos.update(quest, id, { decisions: update.decisions, ...(update.status ? { status: update.status } : {}) })) {
        return { ok: false, message: `Todo ${quest}/${id} could not be updated.` };
    }
    return update.status
        ? { ok: true, message: `Decisions of ${quest}/${id} saved; the todo is ${update.status} now.`, status: update.status }
        : { ok: true, message: `Decisions of ${quest}/${id} saved; some are still open.` };
}
