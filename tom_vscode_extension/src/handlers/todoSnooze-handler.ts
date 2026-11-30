/**
 * The Snooze of a todo reminder notification (services/todoDueReminders.ts,
 * utils/todoSnooze.ts): the VS Code message's **Snooze…** button asks for the
 * step here (5 minutes, 1 hour, tomorrow at the reminder time, a chosen
 * time); Telegram offers the same through the `/snooze` command, whose line
 * the message carries (`snoozeTelegramLine`, the command in
 * telegram-cmd-handlers.ts).
 */

import * as vscode from 'vscode';
import { loadSendToChatConfig } from './handler_shared';
import { liveDueReminderPort, snoozeTodoReminder, type SnoozeOffer, type SnoozeResult } from '../services/todoDueReminders';
import { decodeSnoozeTarget, encodeSnoozeTarget, SNOOZE_STEPS } from '../utils/todoSnooze';
import type { NotifyAction } from '../tools/notify-user-tool';

/** The configured reminder time (`todoPanel.dueReminderTime`), the step `tomorrow` snoozes to. */
export function configuredReminderTime(): string | undefined {
    try { return loadSendToChatConfig()?.todoPanel?.dueReminderTime; } catch { return undefined; }
}

/** The Telegram line of an offer: the command with each step. */
export function snoozeTelegramLine(offer: SnoozeOffer): string {
    return `Snooze: \`/snooze ${offer.questId} ${offer.todoId} ${encodeSnoozeTarget(offer.target)} 5m\` (or 1h, tomorrow, HH:MM, YYYY-MM-DD HH:MM)`;
}

/** The Snooze action of a notification: the button on VS Code, the command line on Telegram. */
export function snoozeAction(offer: SnoozeOffer): NotifyAction {
    return { label: 'Snooze…', telegram: snoozeTelegramLine(offer), run: () => askAndSnooze(offer) };
}

/** Ask for the step and snooze; the outcome is shown as a message. */
async function askAndSnooze(offer: SnoozeOffer): Promise<void> {
    const time = configuredReminderTime() ?? '09:00';
    const items: Array<vscode.QuickPickItem & { step: string }> = [
        ...SNOOZE_STEPS.map((s) => ({ label: s.label, step: s.step, ...(s.step === 'tomorrow' ? { description: `at ${time}` } : {}) })),
        { label: 'Choose a time…', step: '', description: 'HH:MM or YYYY-MM-DD HH:MM' },
    ];
    const picked = await vscode.window.showQuickPick(items, { title: `Snooze todo ${offer.todoId}`, placeHolder: 'Ring again in…' });
    if (!picked) { return; }
    let step = picked.step;
    if (!step) {
        const typed = await vscode.window.showInputBox({
            title: `Snooze todo ${offer.todoId} until`,
            prompt: 'HH:MM (today, or tomorrow once passed) or YYYY-MM-DD HH:MM',
            validateInput: (v) => (/^\s*(([01]?\d|2[0-3]):[0-5]\d|\d{4}-\d{2}-\d{2}[ T]([01]\d|2[0-3]):[0-5]\d)\s*$/.test(v) ? undefined : 'HH:MM or YYYY-MM-DD HH:MM'),
        });
        if (!typed) { return; }
        step = typed.trim();
    }
    const result = await snoozeTodoReminder(liveDueReminderPort(), offer, step, new Date(), configuredReminderTime());
    void (result.ok ? vscode.window.showInformationMessage(result.message) : vscode.window.showWarningMessage(result.message));
}

/**
 * The `/snooze <quest> <todo> <target> <step>` command (Telegram): the
 * target token is the one the notification's line carries; the step as the
 * picker's, a chosen time written `HH:MM` or `YYYY-MM-DD HH:MM`.
 */
export async function snoozeCommand(args: readonly string[]): Promise<SnoozeResult> {
    const [questId, todoId, token, ...rest] = args;
    const target = token ? decodeSnoozeTarget(token) : null;
    if (!questId || !todoId || !target || !rest.length) {
        return { ok: false, message: 'Usage: /snooze <quest> <todo> <target> <5m|1h|tomorrow|HH:MM|YYYY-MM-DD HH:MM> — copy the line of the reminder message.' };
    }
    return snoozeTodoReminder(liveDueReminderPort(), { questId, todoId, target }, rest.join(' '), new Date(), configuredReminderTime());
}
