/**
 * The reminders of the Q&A editor's archives (relevt2; the rules: utils/qaArchive.ts): every window brings back what
 * is due — a Needs attention item of the machine's store (services/needsAttention.ts) and a suggested todo of the
 * workspace's quests (managers/suggestedTodoStore.ts) — whether the Q&A editor is open or not. Each entry that comes
 * back is one USER NOTIFICATIONS entry (the window that brought it back tells it) and refreshes the page.
 *
 * The timer is set to the next reminder, at most {@link MAX_CHECK_MS} ahead: an entry archived in another window or on
 * another machine (a suggestion lives in `_ai`) is seen by then; {@link QaArchiveReminders.reschedule} sets it again at
 * once after an archive of this window.
 */

import { attentionShownSince, listAttentionItems, releaseDueAttentionReminders, readAttentionEntry } from './needsAttention';
import type { NotificationDraft } from './notificationLog';
import { listSuggestedTodos, releaseDueSuggestionReminders } from '../managers/suggestedTodoStore';
import { nextReminder, type ArchiveMark } from '../utils/qaArchive';

/** The longest the timer waits before looking again. */
export const MAX_CHECK_MS = 15 * 60_000;
/** The shortest: a reminder already due is taken a moment later. */
export const MIN_CHECK_MS = 1_000;

export interface QaArchiveReminderPorts {
    /** The quests whose suggestions this window looks after (the workspace's). */
    quests(): string[];
    now(): Date;
    /** Something came back: the Q&A editor refreshes. */
    changed(): void;
    /** USER NOTIFICATIONS. */
    emit(drafts: NotificationDraft[]): void;
}

/** The USER NOTIFICATIONS entry of an entry back from an archive. */
export function reminderDraft(what: 'attention' | 'suggestion', key: string, title: string): NotificationDraft {
    return {
        type: 'attention',
        user: {
            kind: 'attention',
            key: `reminder:${key}`,
            title: what === 'attention' ? `Reminder — back in Needs attention: ${title}` : `Reminder — back in Suggested todos: ${title}`,
            details: [what === 'attention' ? 'From the NA Archive of the Q&A editor' : 'From the TODO Archive of the Q&A editor'],
        },
    };
}

/** Bring back what is due at the ports' now; answers what came back (attention ids, `<quest>/<id>` suggestions). */
export function releaseDueQaReminders(p: QaArchiveReminderPorts): { attention: string[]; suggestions: string[] } {
    const now = p.now();
    const attention = releaseDueAttentionReminders(now);
    const suggestions = releaseDueSuggestionReminders(p.quests(), now);
    const drafts: NotificationDraft[] = [];
    for (const id of attention) {
        const e = readAttentionEntry(id);
        if (e) { drafts.push(reminderDraft('attention', `${id}@${attentionShownSince(e.item)}`, e.item.title)); }
    }
    if (suggestions.length) {
        const open = listSuggestedTodos([...new Set(suggestions.map((s) => s.split('/')[0]))], 'open');
        for (const key of suggestions) {
            const [quest, id] = [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)];
            const e = open.find((x) => x.quest === quest && String(x.todo.id) === id);
            drafts.push(reminderDraft('suggestion', `${key}@${now.toISOString()}`, typeof e?.todo.title === 'string' && e.todo.title ? e.todo.title : key));
        }
    }
    if (drafts.length) { p.emit(drafts); }
    if (attention.length || suggestions.length) { p.changed(); }
    return { attention, suggestions };
}

/** The marks of both archives. */
function marksOf(p: QaArchiveReminderPorts): ArchiveMark[] {
    return [
        ...listAttentionItems().map((e) => e.item.archived),
        ...listSuggestedTodos(p.quests(), 'open').map((e) => e.archive),
    ].filter((m): m is ArchiveMark => !!m);
}

/** How long until the next look: the next reminder, between {@link MIN_CHECK_MS} and {@link MAX_CHECK_MS}. */
export function nextCheckDelay(marks: readonly ArchiveMark[], now: Date): number {
    const next = nextReminder(marks);
    if (!next) { return MAX_CHECK_MS; }
    return Math.min(MAX_CHECK_MS, Math.max(MIN_CHECK_MS, Date.parse(next) - now.getTime()));
}

export interface QaArchiveReminders {
    /** Look again now and set the timer (after this window archived something). */
    reschedule(): void;
    dispose(): void;
}

/** Start the reminders of this window. */
export function startQaArchiveReminders(p: QaArchiveReminderPorts): QaArchiveReminders {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    const run = (): void => {
        if (disposed) { return; }
        if (timer) { clearTimeout(timer); timer = undefined; }
        let delay = MAX_CHECK_MS;
        try {
            releaseDueQaReminders(p);
            delay = nextCheckDelay(marksOf(p), p.now());
        } catch { /* a store not readable now: looked at again later */ }
        timer = setTimeout(run, delay);
        timer.unref?.();
    };
    run();
    return {
        reschedule: run,
        dispose: () => { disposed = true; if (timer) { clearTimeout(timer); timer = undefined; } },
    };
}
