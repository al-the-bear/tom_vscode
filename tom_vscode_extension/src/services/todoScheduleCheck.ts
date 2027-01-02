/**
 * The todo check of a quest window (remindrun1): the repeated todos of the window's quest whose `next_repeat` has
 * come go back to `not-started` (services/repeatedTodoController.ts), and the reminders due now are sent — a `due`
 * date's, a `remind` schedule's moment, a one-shot `reminders` entry (services/todoDueReminders.ts). Two parts of
 * one check, each on its own rule: a reminder does not wait for a repeat, nor the other way round.
 *
 * Every quest window runs it by itself, whatever the global timer switch says (managers/timerEngine.ts plans it):
 * at start, at the moment the next todo acts (utils/todoSchedule.ts), when a todo file of the quest changes, and on
 * Check now. Only the window of the todo's quest acts on it; each release and each reminder is recorded in the todo
 * with a check-and-set, so two windows (or hosts) of one quest release and ring it once.
 *
 * Vscode-free: the todos, the writes and the notifications go through {@link TodoCheckPort}.
 */

import { releaseDueRepeatedTodos, type RepeatedTodoPort } from './repeatedTodoController';
import { sendTodoReminders, type DueReminderPort } from './todoDueReminders';

/** What the check reads and writes. */
export interface TodoCheckPort {
    repeat: RepeatedTodoPort;
    reminders: DueReminderPort;
    /** `todoPanel.dueReminderTime` (HH:MM), the due reminders' moment. */
    dueTime(): string | undefined;
}

/** What one check did: the todos released and reminded, `<quest>/<id>` each, and what failed. */
export interface TodoCheckResult {
    at: string;
    released: string[];
    reminded: string[];
    failed: string[];
}

/** One check of quest `quest` at `now` (see the module comment). */
export async function runTodoCheck(quest: string, port: TodoCheckPort, now: Date = new Date()): Promise<TodoCheckResult> {
    const result: TodoCheckResult = { at: now.toISOString(), released: [], reminded: [], failed: [] };
    if (!quest || quest === 'default') { return result; }
    try {
        const repeats = releaseDueRepeatedTodos({ ...port.repeat, listQuestIds: () => [quest] }, now);
        result.released.push(...repeats.released.map((r) => `${r.questId}/${r.todoId}`));
        result.failed.push(...repeats.failed);
    } catch (e) {
        result.failed.push(`repeat check: ${(e as Error).message}`);
    }
    try {
        const reminders = await sendTodoReminders(port.reminders, [quest], now, port.dueTime());
        result.reminded.push(...reminders.sent.map((r) => `${r.questId}/${r.todoId}`));
        result.failed.push(...reminders.failed);
    } catch (e) {
        result.failed.push(`reminders: ${(e as Error).message}`);
    }
    return result;
}
