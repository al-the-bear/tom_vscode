/**
 * Snoozing a todo reminder, the rules (utils/todoSnooze.ts).
 *
 *   SZ-1 the moments of the steps at a fixed clock: 5m, 1h, tomorrow at the reminder time, a chosen time (HH:MM today
 *        or tomorrow once passed, a date and time, an instant); a past or unreadable one is refused
 *   SZ-2 the target token round-trips; a malformed one is refused
 *   SZ-3 what a snooze writes for each kind: snoozed_until (acknowledged removed) on the entries that rang,
 *        next_remind for the schedule, a one-shot {at} for the due date; due_reminded kept
 *   SZ-4 check-and-set: a todo changed since the ring (or already snoozed) is not written
 */

/* eslint-disable @typescript-eslint/naming-convention -- field names are the todo schema's YAML keys (snake_case) */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { applySnooze, decodeSnoozeTarget, describeSnoozeMoment, encodeSnoozeTarget, ringFingerprint, snoozeMoment, type SnoozeFields } from '../todoSnooze.js';
import { formatRepeatMoment } from '../todoRepeat.js';

const local = (y: number, mo: number, d: number, h = 0, mi = 0): Date => new Date(y, mo - 1, d, h, mi);
const at = (y: number, mo: number, d: number, h = 0, mi = 0): string => formatRepeatMoment(local(y, mo, d, h, mi));
const NOW = local(2026, 11, 30, 16, 40);

describe('todo snooze rules', () => {
    test('SZ-1: the moments', () => {
        const t = (step: string, time = '09:00'): number | undefined => snoozeMoment(step, NOW, time)?.getTime();
        assert.equal(t('5m'), local(2026, 11, 30, 16, 45).getTime());
        assert.equal(t('1h'), local(2026, 11, 30, 17, 40).getTime());
        assert.equal(t('tomorrow'), local(2026, 12, 1, 9).getTime());
        assert.equal(t('tomorrow', '07:30'), local(2026, 12, 1, 7, 30).getTime());
        assert.equal(t('18:15'), local(2026, 11, 30, 18, 15).getTime());
        assert.equal(t('8:00'), local(2026, 12, 1, 8).getTime(), 'passed today: tomorrow');
        assert.equal(t('2026-12-24 10:00'), local(2026, 12, 24, 10).getTime());
        assert.equal(t('2026-12-24T10:00'), local(2026, 12, 24, 10).getTime());
        assert.equal(t('2026-12-24T10:00Z'), Date.UTC(2026, 11, 24, 10));
        assert.equal(t('2026-11-29 10:00'), undefined, 'past');
        assert.equal(t('soon'), undefined);
        assert.equal(describeSnoozeMoment(local(2026, 12, 1, 9, 5)), '2026-12-01 09:05');
    });

    test('SZ-2: the target token', () => {
        const target = { kinds: ['due' as const, 'remind' as const, 'reminder' as const], entries: [0, 2], fingerprint: '1a2b3c4d' };
        assert.equal(encodeSnoozeTarget(target), 'd,r,e0,e2:1a2b3c4d');
        assert.deepEqual(decodeSnoozeTarget('d,r,e0,e2:1a2b3c4d'), target);
        assert.deepEqual(decodeSnoozeTarget('e3:00000000'), { kinds: ['reminder'], entries: [3], fingerprint: '00000000' });
        for (const bad of ['', 'd', 'x:1a2b3c4d', 'd:1a2b', 'd,:1a2b3c4d']) { assert.equal(decodeSnoozeTarget(bad), null, bad); }
    });

    test('SZ-3: what a snooze writes for each kind', () => {
        const rung: SnoozeFields = {
            due_reminded: at(2026, 11, 30, 9),
            next_remind: at(2026, 12, 1, 9),
            reminders: [
                { at: at(2026, 11, 30, 16), acknowledged: '2026-11-30T15:00:00Z' },
                { before: 'PT1H', time: '17:00' },
                { at: at(2026, 11, 30, 16, 30), acknowledged: '2026-11-30T15:30:00Z', snoozed_until: at(2026, 11, 30, 16, 20) },
            ],
        };
        const until = local(2026, 11, 30, 17, 40);
        const written = applySnooze(rung, { kinds: ['due', 'remind', 'reminder'], entries: [0, 2], fingerprint: ringFingerprint(rung) }, until);
        assert.deepEqual(written, {
            due_reminded: at(2026, 11, 30, 9),
            next_remind: at(2026, 11, 30, 17, 40),
            reminders: [
                { at: at(2026, 11, 30, 16), snoozed_until: at(2026, 11, 30, 17, 40) },
                { before: 'PT1H', time: '17:00' },
                { at: at(2026, 11, 30, 16, 30), snoozed_until: at(2026, 11, 30, 17, 40) },
                { at: at(2026, 11, 30, 17, 40) },
            ],
        });
        // Only what rang: the schedule alone leaves the entries and the due date alone.
        const remindOnly = applySnooze(rung, { kinds: ['remind'], entries: [], fingerprint: ringFingerprint(rung) }, until);
        assert.deepEqual(remindOnly, { ...rung, next_remind: at(2026, 11, 30, 17, 40) });
        // A due date alone on a todo without reminders: the one-shot entry is the list.
        const due = { due_reminded: at(2026, 11, 30, 9) };
        assert.deepEqual(applySnooze(due, { kinds: ['due'], entries: [], fingerprint: ringFingerprint(due) }, until),
            { due_reminded: at(2026, 11, 30, 9), reminders: [{ at: at(2026, 11, 30, 17, 40) }] });
    });

    test('SZ-4: check-and-set', () => {
        const rung: SnoozeFields = { next_remind: at(2026, 12, 1, 9) };
        const target = { kinds: ['remind' as const], entries: [], fingerprint: ringFingerprint(rung) };
        const once = applySnooze(rung, target, local(2026, 11, 30, 17));
        assert.ok(once);
        assert.equal(applySnooze(once, target, local(2026, 11, 30, 18)), null, 'snoozed already');
        assert.equal(applySnooze({ next_remind: at(2026, 12, 2, 9) }, target, local(2026, 11, 30, 18)), null, 'changed since the ring');
        assert.equal(applySnooze(rung, { kinds: ['reminder'], entries: [4], fingerprint: ringFingerprint(rung) }, local(2026, 11, 30, 18)), null, 'no such entry');
        // Values compare as text: a number and its string are the same field.
        assert.equal(ringFingerprint({ reminders: [{ at: 'x', acknowledged: 'y' }] }), ringFingerprint({ reminders: [{ acknowledged: 'y', at: 'x' }] }));
    });
});
