/**
 * The reminders of todos (vscimpb152aa, vscimpb152ab): checked on the
 * repeated-todo controller's tick (managers/timerEngine.ts,
 * `runRepeatedTodoCheck`), beside the release of repeated todos. A todo rings
 * through three fields (the rules: utils/todoDue.ts, utils/todoRemind.ts):
 *
 * - its `due` date, once, at `todoPanel.dueReminderTime` (default 09:00
 *   local) or any later check — recorded in `due_reminded`;
 * - its `remind` schedule, at each moment `next_remind` names — which then
 *   moves on, `remind_count` counting;
 * - each entry of its one-shot `reminders`, once — recorded in its
 *   `acknowledged`.
 *
 * Each is first recorded with a check-and-set under the todo file's lock
 * (`markDueReminded`, `markRemindSent`, `markReminderEntrySent`), so of two
 * controllers on the same file one sends; what one todo has due at a check
 * goes out as ONE notification through `tomAi_notifyUser`'s channel `auto` —
 * the quest's Telegram where set up, else a VS Code message — naming the
 * quest, the todo and why it rings. Completed, cancelled (and, for `remind`
 * and `reminders`, `waiting-for-repeat`) todos ring nothing.
 *
 * The notification offers **Snooze** (utils/todoSnooze.ts): 5 minutes, 1 hour,
 * tomorrow at the reminder time, or a chosen time — what it rang comes back
 * then (`snoozeTodoReminder`). On VS Code it is the message's button; on
 * Telegram, the `/snooze` commands the message lists.
 *
 * A due date that rings also sets off what the todo's due date stands for (`dueRang`): a reporter's confirmation
 * todo of an issue (collab_execution 11_cex2) closes its report as fixed.
 *
 * Only the window of the todo's quest sends (the user's rule for now): the
 * check is given that one quest. The record is in the todo either way, so
 * when more windows send, it still goes out once.
 */

import { dueDateOf, dueReminderText, isDueReminderDue, localDate, localMoment, reminderTime, type DueTodo } from '../utils/todoDue';
import {
    describeRemind, describeReminderEntry, isRemindDue, isReminderEntryDue,
    type RemindTodo, type TodoReminderEntry,
} from '../utils/todoRemind';
import { describeSnoozeMoment, ringFingerprint, snoozeMoment, type ReminderKind, type SnoozeTarget } from '../utils/todoSnooze';
import { hostPort } from './hostPorts';

export type { ReminderKind } from '../utils/todoSnooze';

/** A todo as the check reads it. */
export type ReminderTodo = DueTodo & RemindTodo & { id: string; title?: string; reminders?: TodoReminderEntry[] };

/** What the check reads, writes and sends through; the live one is the todo manager and notifyUserLive. */
export interface DueReminderPort {
    readTodos(questId: string): ReminderTodo[];
    /** Check-and-set: true when this call recorded the reminder (and so sends it). */
    markReminded(questId: string, todoId: string, due: string, stamp: string): boolean;
    /** Check-and-set of a `remind` reminder: true when `next_remind` was still `expected` and moved on. Absent: schedules are not checked. */
    markRemindSent?(questId: string, todoId: string, expected: string, now: Date): boolean;
    /** Check-and-set of `reminders[index]`: true when it was still `entry`, due, and is now acknowledged. Absent: one-shot reminders are not checked. */
    markReminderEntrySent?(questId: string, todoId: string, index: number, entry: TodoReminderEntry, now: Date): boolean;
    /** Send the notification; `snooze` offers the Snooze action for what it rang (absent: none offered). */
    notify(message: string, title: string, snooze?: SnoozeOffer): Promise<unknown> | unknown;
    /** One todo read again, after the ring, for the snooze fingerprint. Absent: no Snooze offered. */
    readTodo?(questId: string, todoId: string): ReminderTodo | undefined;
    /** Check-and-set of a snooze (questTodoManager.snoozeTodoReminders): true when it wrote. Absent: no Snooze offered. */
    snooze?(questId: string, todoId: string, target: SnoozeTarget, until: Date): boolean;
    /**
     * A todo's due date rang (after its notification): what the todo's due date sets off — a reporter's confirmation
     * todo closes its report as fixed (collab_execution 11_cex2). Absent: nothing is set off.
     */
    dueRang?(questId: string, todo: ReminderTodo): Promise<unknown> | unknown;
}

/** The Snooze a notification offers: the todo and what it rang. */
export interface SnoozeOffer {
    questId: string;
    todoId: string;
    target: SnoozeTarget;
}

/** One reminder sent. */
export interface SentDueReminder {
    questId: string;
    todoId: string;
    due: string;
}

/** One notification sent: the todo and why it rang. */
export interface SentTodoReminder {
    questId: string;
    todoId: string;
    kinds: ReminderKind[];
    /** The `due` date, when the due reminder is one of them. */
    due?: string;
}

/** The notification's text: the quest, the todo, and every reason it rings now. */
export function todoReminderText(questId: string, todo: ReminderTodo, reasons: readonly string[]): string {
    return `Quest ${questId}: todo ${todo.id}${todo.title ? ` — ${todo.title}` : ''}: ${reasons.join('; ')}.`;
}

/**
 * Send every reminder of `questIds` due at `now` — the due date's, the
 * `remind` schedule's and the one-shot `reminders`' — one notification per
 * todo; answers what was sent and what failed.
 */
export async function sendTodoReminders(
    port: DueReminderPort,
    questIds: readonly string[],
    now: Date = new Date(),
    time?: string,
): Promise<{ sent: SentTodoReminder[]; failed: string[] }> {
    const sent: SentTodoReminder[] = [];
    const failed: string[] = [];
    const at = reminderTime(time);
    const today = localDate(now);
    for (const questId of questIds) {
        let todos: ReminderTodo[];
        try { todos = port.readTodos(questId); } catch { continue; }
        for (const todo of todos) {
            const kinds: ReminderKind[] = [];
            const entries: number[] = [];
            const reasons: string[] = [];
            let due: string | undefined;
            const key = `${questId}/${todo.id}`;
            try {
                if (isDueReminderDue(todo, now, at)) {
                    const d = dueDateOf(todo)!;
                    if (port.markReminded(questId, todo.id, d, localMoment(now))) {
                        kinds.push('due'); due = d;
                        reasons.push(d < today ? `was due on ${d} (overdue)` : `is due today (${d})`);
                    }
                }
                if (port.markRemindSent && todo.remind && todo.next_remind && isRemindDue(todo, now)) {
                    if (port.markRemindSent(questId, todo.id, todo.next_remind, now)) {
                        kinds.push('remind');
                        reasons.push(`reminder (${describeRemind(todo.remind)})`);
                    }
                }
                if (port.markReminderEntrySent) {
                    (todo.reminders ?? []).forEach((entry, index) => {
                        if (!isReminderEntryDue(entry, todo.status, todo.due, now)) { return; }
                        if (port.markReminderEntrySent!(questId, todo.id, index, entry, now)) {
                            if (!kinds.includes('reminder')) { kinds.push('reminder'); }
                            entries.push(index);
                            reasons.push(`reminder ${describeReminderEntry(entry)}`);
                        }
                    });
                }
            } catch {
                failed.push(key);
            }
            if (!kinds.length) { continue; }
            try {
                const onlyDue = kinds.length === 1 && kinds[0] === 'due';
                const offer = snoozeOffer(port, questId, todo.id, kinds, entries);
                await port.notify(onlyDue ? dueReminderText(questId, todo, today) : todoReminderText(questId, todo, reasons), onlyDue ? 'Todo due' : 'Todo reminder', offer);
                sent.push({ questId, todoId: todo.id, kinds, ...(due ? { due } : {}) });
            } catch {
                if (!failed.includes(key)) { failed.push(key); }
            }
            if (due && port.dueRang) {
                try { await port.dueRang(questId, todo); } catch { if (!failed.includes(key)) { failed.push(key); } }
            }
        }
    }
    return { sent, failed };
}

/** The Snooze of what a todo rang: its reminder fields as the ring left them. Undefined when the port cannot snooze. */
function snoozeOffer(port: DueReminderPort, questId: string, todoId: string, kinds: ReminderKind[], entries: number[]): SnoozeOffer | undefined {
    if (!port.readTodo || !port.snooze) { return undefined; }
    const after = port.readTodo(questId, todoId);
    if (!after) { return undefined; }
    return { questId, todoId, target: { kinds: [...kinds], entries: [...entries], fingerprint: ringFingerprint(after) } };
}

/** How a snooze went: written, the notification already snoozed (or the todo changed), or a step that does not read. */
export interface SnoozeResult {
    ok: boolean;
    /** The moment it comes back (when written). */
    until?: Date;
    message: string;
}

/**
 * Snooze what `offer` rang by `step` (utils/todoSnooze.ts `snoozeMoment`:
 * `5m`, `1h`, `tomorrow` at `time`, or a chosen time) at `now`. The write is
 * a check-and-set; a lock held by another writer is tried again a few times.
 */
export async function snoozeTodoReminder(
    port: Pick<DueReminderPort, 'snooze'>,
    offer: SnoozeOffer,
    step: string,
    now: Date = new Date(),
    time?: string,
    wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<SnoozeResult> {
    const until = snoozeMoment(step, now, reminderTime(time));
    if (!until) { return { ok: false, message: `Snooze: "${step}" is not a time to come; use 5m, 1h, tomorrow, HH:MM or YYYY-MM-DD HH:MM.` }; }
    if (!port.snooze) { return { ok: false, message: 'Snooze is not available here.' }; }
    for (let attempt = 0; attempt < 3; attempt++) {
        if (port.snooze(offer.questId, offer.todoId, offer.target, until)) {
            return { ok: true, until, message: `Todo ${offer.todoId} snoozed until ${describeSnoozeMoment(until)}.` };
        }
        if (attempt < 2) { await wait(200); }
    }
    return { ok: false, message: `Todo ${offer.todoId}: not snoozed — it was snoozed already or has changed since the reminder.` };
}

/** Send every due-date reminder of `questIds` at `now` (sendTodoReminders with only the due date checked). */
export async function sendDueReminders(
    port: DueReminderPort,
    questIds: readonly string[],
    now: Date = new Date(),
    time?: string,
): Promise<{ sent: SentDueReminder[]; failed: string[] }> {
    const dueOnly: DueReminderPort = { readTodos: port.readTodos.bind(port), markReminded: port.markReminded.bind(port), notify: port.notify.bind(port) };
    const result = await sendTodoReminders(dueOnly, questIds, now, time);
    return { sent: result.sent.map((s) => ({ questId: s.questId, todoId: s.todoId, due: s.due ?? '' })), failed: result.failed };
}

/** The live port: the quest todo manager (loaded lazily: it pulls in vscode) and the reminder notification (a host port). */
export function liveDueReminderPort(): DueReminderPort {
    /* eslint-disable @typescript-eslint/no-require-imports */
    const manager = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
    /* eslint-enable @typescript-eslint/no-require-imports */
    return {
        // The reminders read the file form (utils/todoRemind.ts, utils/todoDue.ts).
        readTodos: (questId) => manager.readAllTodos(questId).map((t) => ({ ...manager.todoJsonOf(t), id: t.id }) as ReminderTodo),
        markReminded: (questId, todoId, due, stamp) => manager.markDueReminded(questId, todoId, due, stamp),
        markRemindSent: (questId, todoId, expected, now) => manager.markRemindSent(questId, todoId, expected, now),
        markReminderEntrySent: (questId, todoId, index, entry, now) => manager.markReminderEntrySent(questId, todoId, index, entry, now),
        // The notification and its Snooze are the handlers': a host port (services/hostPorts.ts).
        notify: (message, title, snooze) => hostPort('notifyTodoReminder')(message, title, snooze),
        readTodo: (questId, todoId) => {
            const t = manager.findTodoById(questId, todoId);
            return t ? { ...manager.todoJsonOf(t), id: t.id } as ReminderTodo : undefined;
        },
        snooze: (questId, todoId, target, until) => manager.snoozeTodoReminders(questId, todoId, target, until),
        // What a due date sets off is the handlers': a host port (a reporter's confirmation todo, 11_cex2).
        dueRang: (questId, todo) => hostPort('todoDueRang')(questId, todo as unknown as Record<string, unknown> & { id: string }),
    };
}
