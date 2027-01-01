/**
 * The Q&A editor's archives (relevt2): the **NA Archive** (Needs attention items) and the **TODO Archive** (suggested
 * todos). The user moves an entry there with a reminder, or none; at the reminder's time it comes back to its tab, new
 * again. Pure: the choices, their times, the order of an archive, the mark a suggestion keeps in its notes.
 *
 * - **The mark** ({@link ArchiveMark}): when it was archived and, with a reminder, when it comes back. A Needs attention
 *   item keeps it in its item file (`archived`, services/attentionStore.ts); a suggestion as a note line of the
 *   suggestion store, `[qa-archive <archived at> <remind at | none>]` ({@link archiveNoteLine}).
 * - **The reminders** ({@link REMINDER_CHOICES}), in the picker's order: hours from now, tomorrow at 06:00 or 12:00
 *   local time, days and weeks from now (the same time of day), or none.
 * - **The order** ({@link compareArchived}): the entries without a reminder first (the last archived on top), then by
 *   reminder, the next one on top.
 */

/** An entry's archive mark: ISO times. */
export interface ArchiveMark {
    /** When it was archived. */
    at: string;
    /** When it comes back; absent: no reminder, it stays until restored. */
    remindAt?: string;
}

/** What a reminder choice is. */
export type ReminderChoiceKind = { kind: 'hours'; n: number } | { kind: 'tomorrow'; hour: number } | { kind: 'days'; n: number } | { kind: 'none' };

export interface ReminderChoice {
    id: string;
    label: string;
    when: ReminderChoiceKind;
}

const hours = (n: number): ReminderChoice => ({ id: `${n}h`, label: `${n} h`, when: { kind: 'hours', n } });
const days = (n: number, label = `${n} days`): ReminderChoice => ({ id: `${n}d`, label, when: { kind: 'days', n } });

/** The reminder picker's rows, in order. */
export const REMINDER_CHOICES: readonly ReminderChoice[] = [
    hours(1), hours(2), hours(4), hours(8), hours(12),
    { id: 'tomorrow-6', label: 'Tomorrow 06:00', when: { kind: 'tomorrow', hour: 6 } },
    // Why noon: the user's list names "tomorrow 12am" after "tomorrow 6am", i.e. the later of the two in the day.
    { id: 'tomorrow-12', label: 'Tomorrow 12:00 (noon)', when: { kind: 'tomorrow', hour: 12 } },
    days(2), days(3), days(4), days(5), days(6), days(7),
    days(14, '2 weeks'), days(21, '3 weeks'), days(28, '4 weeks'),
    { id: 'none', label: 'No reminder', when: { kind: 'none' } },
];

/** The choice `id`, if there is one. */
export function reminderChoice(id: string): ReminderChoice | undefined {
    return REMINDER_CHOICES.find((c) => c.id === id);
}

/** When choice `choice` reminds, chosen at `now` (ISO), or undefined for no reminder. */
export function reminderTime(choice: ReminderChoice, now: Date): string | undefined {
    const w = choice.when;
    if (w.kind === 'none') { return undefined; }
    if (w.kind === 'hours') { return new Date(now.getTime() + w.n * 3_600_000).toISOString(); }
    const d = new Date(now);
    if (w.kind === 'tomorrow') {
        d.setDate(d.getDate() + 1);
        d.setHours(w.hour, 0, 0, 0);
        return d.toISOString();
    }
    // Days on the calendar, local time: the same time of day across a daylight-saving change.
    d.setDate(d.getDate() + w.n);
    return d.toISOString();
}

/** The mark of an entry archived at `now` with `choice`. */
export function archiveMark(choice: ReminderChoice, now: Date): ArchiveMark {
    const remindAt = reminderTime(choice, now);
    return { at: now.toISOString(), ...(remindAt ? { remindAt } : {}) };
}

/** Whether `mark`'s reminder has come at `now`. */
export function reminderDue(mark: ArchiveMark, now: Date): boolean {
    return !!mark.remindAt && Date.parse(mark.remindAt) <= now.getTime();
}

/** The archive's order: no reminder first (the last archived on top), then by reminder, the next one on top. */
export function compareArchived(a: ArchiveMark, b: ArchiveMark): number {
    if (!a.remindAt || !b.remindAt) {
        if (a.remindAt) { return 1; }
        if (b.remindAt) { return -1; }
        return b.at.localeCompare(a.at);
    }
    return a.remindAt.localeCompare(b.remindAt) || b.at.localeCompare(a.at);
}

/** The next reminder of `marks` (ISO), if any has one. */
export function nextReminder(marks: readonly ArchiveMark[]): string | undefined {
    return marks.map((m) => m.remindAt).filter((r): r is string => !!r).sort()[0];
}

/** A suggestion's archive mark as a note line of the suggestion store. */
export const ARCHIVE_NOTE_LINE = /^\[qa-archive (\S+) (\S+)\]$/;

/** The note line of `mark`. */
export function archiveNoteLine(mark: ArchiveMark): string {
    return `[qa-archive ${mark.at} ${mark.remindAt ?? 'none'}]`;
}

/** The mark a note line holds, or undefined when it is none. */
export function parseArchiveNoteLine(line: string): ArchiveMark | undefined {
    const m = ARCHIVE_NOTE_LINE.exec(line.trim());
    if (!m || Number.isNaN(Date.parse(m[1]))) { return undefined; }
    const remind = m[2] !== 'none' && !Number.isNaN(Date.parse(m[2])) ? m[2] : undefined;
    return { at: m[1], ...(remind ? { remindAt: remind } : {}) };
}

/** A mark as read from JSON (an item file), or undefined. */
export function parseArchiveMark(raw: unknown): ArchiveMark | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return undefined; }
    const r = raw as Record<string, unknown>;
    if (typeof r.at !== 'string' || Number.isNaN(Date.parse(r.at))) { return undefined; }
    const remindAt = typeof r.remindAt === 'string' && !Number.isNaN(Date.parse(r.remindAt)) ? r.remindAt : undefined;
    return { at: r.at, ...(remindAt ? { remindAt } : {}) };
}
