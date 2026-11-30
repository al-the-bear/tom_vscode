/**
 * Snoozing a todo reminder (the rules, pure): what one notification rang —
 * the due date, the `remind` schedule, entries of `reminders` — comes back at
 * the snooze moment. The steps are Webwork's: 5 minutes, 1 hour, tomorrow at
 * the default reminder time (`todoPanel.dueReminderTime`), or a chosen time.
 *
 * What a snooze writes, one write per todo:
 * - each `reminders` entry that rang: `snoozed_until` = the moment, its
 *   `acknowledged` removed again so it rings then;
 * - a `remind` schedule that rang: `next_remind` = the moment (`remind_count`
 *   unchanged);
 * - the due date: a one-shot `{at: <moment>}` entry added to `reminders` (the
 *   due ring stays recorded in `due_reminded`).
 *
 * The notification carries a fingerprint of the todo's reminder fields as the
 * ring left them; a snooze writes only while they are still so (check-and-set),
 * so a notification is snoozed once — a second click, a second window or a
 * repeated Telegram command finds them changed and writes nothing.
 *
 * Times are the machine's local time. vscode-free.
 */

/* eslint-disable @typescript-eslint/naming-convention -- `due_reminded`, `next_remind`, `snoozed_until`: the todo schema's YAML keys */

import { formatRepeatMoment } from './todoRepeat';
import type { TodoReminderEntry } from './todoRemind';

/** Why a todo rang: its due date, its `remind` schedule, a `reminders` entry. */
export type ReminderKind = 'due' | 'remind' | 'reminder';

/** What one notification rang, and the todo's reminder fields as the ring left them. */
export interface SnoozeTarget {
    kinds: ReminderKind[];
    /** The indices of the `reminders` entries that rang. */
    entries: number[];
    /** {@link ringFingerprint} of the todo after the ring. */
    fingerprint: string;
}

/** The reminder fields of a todo a snooze reads and writes. */
export interface SnoozeFields {
    due_reminded?: string;
    next_remind?: string;
    reminders?: TodoReminderEntry[];
}

/** The steps offered, in order: their value (also the Telegram command's argument) and label. */
export const SNOOZE_STEPS: ReadonlyArray<{ step: string; label: string }> = [
    { step: '5m', label: '5 minutes' },
    { step: '1h', label: '1 hour' },
    { step: 'tomorrow', label: 'Tomorrow' },
];

const pad = (n: number): string => String(n).padStart(2, '0');

/**
 * The moment a snooze `step` names at `now`: `5m`, `1h`, `tomorrow` (at
 * `defaultTime`, HH:MM), or a chosen time — `HH:MM` (today, tomorrow when it
 * has passed), `YYYY-MM-DD HH:MM` (or with `T`), or an instant with its
 * offset. Null when it does not read or is not after `now`.
 */
export function snoozeMoment(step: string, now: Date, defaultTime: string): Date | null {
    const text = step.trim();
    if (text === '5m') { return new Date(now.getTime() + 5 * 60 * 1000); }
    if (text === '1h') { return new Date(now.getTime() + 60 * 60 * 1000); }
    if (text === 'tomorrow') {
        const [h, m] = (/^([01]\d|2[0-3]):[0-5]\d$/.test(defaultTime) ? defaultTime : '09:00').split(':').map(Number);
        return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, h, m);
    }
    const time = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text);
    if (time) {
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), Number(time[1]), Number(time[2]));
        return today.getTime() > now.getTime() ? today : new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, Number(time[1]), Number(time[2]));
    }
    const local = /^(\d{4})-(\d{2})-(\d{2})[ T]([01]\d|2[0-3]):([0-5]\d)$/.exec(text);
    let moment: Date | null = null;
    if (local) {
        moment = new Date(Number(local[1]), Number(local[2]) - 1, Number(local[3]), Number(local[4]), Number(local[5]));
    } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/.test(text)) {
        moment = new Date(text);
    }
    if (!moment || isNaN(moment.getTime()) || moment.getTime() <= now.getTime()) { return null; }
    return moment;
}

/** The snooze moment in words: `2026-11-30 17:05`. */
export function describeSnoozeMoment(moment: Date): string {
    return `${moment.getFullYear()}-${pad(moment.getMonth() + 1)}-${pad(moment.getDate())} ${pad(moment.getHours())}:${pad(moment.getMinutes())}`;
}

/** A short fingerprint (FNV-1a, 8 hex digits) of a todo's reminder fields; values compared as text. */
export function ringFingerprint(fields: SnoozeFields): string {
    const entries = (fields.reminders ?? []).map((e) => Object.keys(e).sort().map((k) => [k, String((e as Record<string, unknown>)[k])]));
    const text = JSON.stringify([String(fields.due_reminded ?? ''), String(fields.next_remind ?? ''), entries]);
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
}

/** The target as one token (the Telegram command's): `d,r,e0,e2:1a2b3c4d`. */
export function encodeSnoozeTarget(target: SnoozeTarget): string {
    const parts = [
        ...(target.kinds.includes('due') ? ['d'] : []),
        ...(target.kinds.includes('remind') ? ['r'] : []),
        ...target.entries.map((i) => `e${i}`),
    ];
    return `${parts.join(',')}:${target.fingerprint}`;
}

/** {@link encodeSnoozeTarget} read back; null when the token does not read. */
export function decodeSnoozeTarget(token: string): SnoozeTarget | null {
    const m = /^((?:d|r|e\d+)(?:,(?:d|r|e\d+))*):([0-9a-f]{8})$/.exec(token.trim());
    if (!m) { return null; }
    const parts = m[1].split(',');
    const entries = parts.filter((p) => p.startsWith('e')).map((p) => Number(p.slice(1)));
    const kinds: ReminderKind[] = [
        ...(parts.includes('d') ? ['due' as const] : []),
        ...(parts.includes('r') ? ['remind' as const] : []),
        ...(entries.length ? ['reminder' as const] : []),
    ];
    return { kinds, entries, fingerprint: m[2] };
}

/**
 * The fields a snooze of `target` to `until` writes, or null when the todo is
 * no longer as the ring left it (another snooze, an edit, a later ring): then
 * nothing is written.
 */
export function applySnooze(fields: SnoozeFields, target: SnoozeTarget, until: Date): SnoozeFields | null {
    if (ringFingerprint(fields) !== target.fingerprint) { return null; }
    const moment = formatRepeatMoment(until);
    const reminders = (fields.reminders ?? []).map((e) => ({ ...e }));
    for (const index of target.entries) {
        const entry = reminders[index];
        if (!entry) { return null; }
        delete entry.acknowledged;
        entry.snoozed_until = moment;
    }
    if (target.kinds.includes('due')) { reminders.push({ at: moment }); }
    return {
        ...(fields.due_reminded !== undefined ? { due_reminded: fields.due_reminded } : {}),
        ...(target.kinds.includes('remind') ? { next_remind: moment } : fields.next_remind !== undefined ? { next_remind: fields.next_remind } : {}),
        ...(reminders.length ? { reminders } : {}),
    };
}
