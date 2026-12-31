/**
 * The answers to a todo's open decisions, as the Q&A editor's Decisions tab and the todos page (at the desk and on a
 * paired phone, the idea remote_control, part-todos) write them — one place for both.
 *
 * - {@link writeTodoDecision}: one decision's answer written as the user types, into its `decision` field; an empty
 *   text clears it. The status is never changed (pefix1): only Answer done or an explicit status change takes the
 *   todo out of `decision-needed`. Refused for a todo in progress, completed or cancelled (its decisions are
 *   read-only).
 * - {@link releaseTodoDecisions}: Answer done — the todo leaves `decision-needed` (`not-started`, a group todo
 *   `group`).
 * - {@link skipTodoDecisions}: Skip — the todo leaves the Decisions list (machine-wide) and stays as it is; a queue
 *   held on it brings it back.
 */

import { findTodoRecordById, releaseDecisions, updateTodoRecord } from '../managers/questTodoManager';
import { TodoDecision } from 'tom_aiom_ts';
import { setDecisionText } from 'tom_aiom_ts_api';
import { skipDecisionTodo } from './qaPageData';

/** Write the answer of decision `index` of todo `todoId` of quest `quest` (see the module comment). */
export function writeTodoDecision(quest: string, todoId: string, index: number, text: string): { ok: true } | { ok: false; error: string } {
    const todo = findTodoRecordById(quest, todoId);
    if (!todo) { return { ok: false, error: `No todo ${todoId} in quest ${quest}.` }; }
    if (['in-progress', 'completed', 'cancelled'].includes(String(todo.status))) {
        return { ok: false, error: `Todo ${todoId} is ${todo.status}: its decisions are read-only.` };
    }
    // The API's decision helpers take and give the file form.
    const decisions = setDecisionText(todo.decisions?.map((d) => d.toJson()), index, text);
    if (!decisions) { return { ok: false, error: `Todo ${todoId} has no decision ${index + 1}.` }; }
    const after = updateTodoRecord(quest, todoId, { decisions: decisions.map((d) => TodoDecision.fromJson(d)) });
    return after ? { ok: true } : { ok: false, error: `Todo ${todoId} could not be updated.` };
}

/** Answer done: todo `todoId` of quest `quest` leaves `decision-needed` (`releaseDecisions`). */
export function releaseTodoDecisions(quest: string, todoId: string): { ok: true; status: string; changed: boolean } | { ok: false; error: string } {
    return releaseDecisions(quest, todoId);
}

/** Skip: todo `todoId` of quest `quest` leaves the Decisions list and stays as it is; a queue held on it brings it back. */
export function skipTodoDecisions(quest: string, todoId: string): { ok: true } | { ok: false; error: string } {
    if (!findTodoRecordById(quest, todoId)) { return { ok: false, error: `Todo ${quest}/${todoId} was not found.` }; }
    return skipDecisionTodo(`${quest}|${todoId}`) ? { ok: true } : { ok: false, error: 'There is no place to keep it on this machine.' };
}
