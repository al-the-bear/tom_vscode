/**
 * When a quest's todos act next (remindrun1): the repeat a `waiting-for-repeat` todo comes back at (`next_repeat`),
 * its `due` date's reminder (at `todoPanel.dueReminderTime`, once: `due_reminded`), its `remind` schedule's next moment
 * (`next_remind`) and each open one-shot `reminders` entry (its moment, or later while snoozed). The engine's todo
 * check (managers/timerEngine.ts) sleeps until the earliest of them instead of polling, with a longest wait as a safety
 * net, and the todo panel's detail shows a todo's next action. The rules are the checks' own (utils/todoRepeat.ts,
 * utils/todoDue.ts, utils/todoRemind.ts): what this module names as due is what the check acts on.
 *
 * Pure.
 */

import { parseRepeatMoment, type RepeatedTodo } from './todoRepeat';
import { dueDateOf, dueReminderMoment, reminderTime, type DueTodo } from './todoDue';
import {
    parseInstant, reminderEntryError, reminderEntryMoment, remindRuleError, ringsAtAll,
    type RemindTodo, type TodoReminderEntry,
} from './todoRemind';

/** A todo as the schedule reads it. */
export type ScheduledTodo = RepeatedTodo & DueTodo & RemindTodo & { id: string; reminders?: TodoReminderEntry[] };

/** What a todo does next: comes back (`repeat`), rings its due date (`due`), its schedule (`remind`) or an entry (`reminder`). */
export type TodoActionKind = 'repeat' | 'due' | 'remind' | 'reminder';

/** One action of a todo and its moment (in the past: due now, the next check takes it). */
export interface TodoAction {
    todoId: string;
    kind: TodoActionKind;
    at: Date;
}

const CLOSED = new Set(['completed', 'cancelled']);

/** The actions of `todo` still to come (or due now), in moment order. */
export function todoActions(todo: ScheduledTodo, dueTime?: string): TodoAction[] {
    const out: TodoAction[] = [];
    const add = (kind: TodoActionKind, at: Date | null): void => { if (at && !Number.isNaN(at.getTime())) { out.push({ todoId: todo.id, kind, at }); } };
    if (todo.status === 'waiting-for-repeat') { add('repeat', parseRepeatMoment(todo.next_repeat)); }
    const due = dueDateOf(todo);
    if (due && !CLOSED.has(todo.status ?? '') && !(todo.due_reminded ?? '').trim()) { add('due', dueReminderMoment(due, reminderTime(dueTime))); }
    if (ringsAtAll(todo.status) && todo.remind && !remindRuleError(todo.remind)) { add('remind', parseRepeatMoment(todo.next_remind)); }
    if (ringsAtAll(todo.status)) {
        for (const entry of todo.reminders ?? []) {
            if (reminderEntryError(entry) || (entry.acknowledged ?? '').trim()) { continue; }
            const moment = reminderEntryMoment(entry, todo.due);
            const snoozed = parseInstant(entry.snoozed_until);
            add('reminder', moment && snoozed && snoozed.getTime() > moment.getTime() ? snoozed : moment);
        }
    }
    return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** The next action of `todo` (the earliest), or undefined when it has none. */
export function nextTodoAction(todo: ScheduledTodo, dueTime?: string): TodoAction | undefined {
    return todoActions(todo, dueTime)[0];
}

/** The earliest action of `todos`, or undefined when none has one. */
export function earliestTodoAction(todos: readonly ScheduledTodo[], dueTime?: string): TodoAction | undefined {
    let best: TodoAction | undefined;
    for (const t of todos) {
        const a = nextTodoAction(t, dueTime);
        if (a && (!best || a.at.getTime() < best.at.getTime())) { best = a; }
    }
    return best;
}

/**
 * When the check runs next after `now`: at the earliest action still to come, but never later than `maxWaitMs`
 * from now (the safety net for a change no watcher saw, a clock that jumped); an action already due runs at once
 * (`now`).
 */
export function nextCheckAt(todos: readonly ScheduledTodo[], now: Date, maxWaitMs: number, dueTime?: string): { at: Date; action?: TodoAction } {
    const limit = new Date(now.getTime() + Math.max(60_000, maxWaitMs));
    const action = earliestTodoAction(todos, dueTime);
    if (!action) { return { at: limit }; }
    if (action.at.getTime() <= now.getTime()) { return { at: now, action }; }
    return action.at.getTime() < limit.getTime() ? { at: action.at, action } : { at: limit };
}

/** The longest wait between two checks, from `todoPanel.todoCheckMaxWaitMinutes` (default 60, at least 1). */
export const TODO_CHECK_DEFAULT_MAX_WAIT_MINUTES = 60;
export function todoCheckMaxWaitMs(minutes: unknown): number {
    const n = typeof minutes === 'number' && Number.isFinite(minutes) && minutes >= 1 ? minutes : TODO_CHECK_DEFAULT_MAX_WAIT_MINUTES;
    return Math.round(n * 60_000);
}

/** An action in words for the todo panel and the Timed Requests line: `comes back 2027-01-04 09:00`. */
export function describeTodoAction(a: TodoAction, now: Date): string {
    const pad = (n: number): string => String(n).padStart(2, '0');
    const when = `${a.at.getFullYear()}-${pad(a.at.getMonth() + 1)}-${pad(a.at.getDate())} ${pad(a.at.getHours())}:${pad(a.at.getMinutes())}`;
    const what = { repeat: 'comes back', due: 'due reminder', remind: 'reminder', reminder: 'reminder' }[a.kind];
    return a.at.getTime() <= now.getTime() ? `${what} due now (since ${when})` : `${what} ${when}`;
}
