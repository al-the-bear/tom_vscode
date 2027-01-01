/**
 * The Q&A editor's archives (relevt2; utils/qaArchive.ts), pure.
 *
 *   QARC-1 the reminder choices in the user's order: 1 h, 2 h, 4 h, 8 h, 12 h, tomorrow 06:00, tomorrow 12:00 (noon),
 *          2 … 7 days, 2, 3, 4 weeks, no reminder
 *   QARC-2 their times: hours from now; tomorrow at 06:00 / 12:00 local time (also chosen late in the evening); days
 *          and weeks on the calendar at the same time of day; none: no time; the mark of an archive; a due reminder
 *   QARC-3 the order: no reminder first (the last archived on top), then by reminder, the next one on top; the next
 *          reminder of several marks
 *   QARC-4 a suggestion's note line: written and read back, with and without a reminder; other lines are none
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    archiveMark, archiveNoteLine, compareArchived, nextReminder, parseArchiveMark, parseArchiveNoteLine, REMINDER_CHOICES, reminderChoice, reminderDue, reminderTime,
    type ArchiveMark,
} from '../qaArchive';

const choice = (id: string) => reminderChoice(id)!;

describe('the Q&A archives', () => {
    test('QARC-1: the reminder choices', () => {
        assert.deepEqual(REMINDER_CHOICES.map((c) => c.label), [
            '1 h', '2 h', '4 h', '8 h', '12 h', 'Tomorrow 06:00', 'Tomorrow 12:00 (noon)',
            '2 days', '3 days', '4 days', '5 days', '6 days', '7 days', '2 weeks', '3 weeks', '4 weeks', 'No reminder',
        ]);
        assert.equal(new Set(REMINDER_CHOICES.map((c) => c.id)).size, REMINDER_CHOICES.length, 'ids unique');
        assert.equal(reminderChoice('nope'), undefined);
    });

    test('QARC-2: the times', () => {
        const now = new Date(2027, 0, 1, 21, 30);
        assert.equal(reminderTime(choice('1h'), now), new Date(2027, 0, 1, 22, 30).toISOString());
        assert.equal(reminderTime(choice('12h'), now), new Date(2027, 0, 2, 9, 30).toISOString());
        assert.equal(reminderTime(choice('tomorrow-6'), now), new Date(2027, 0, 2, 6, 0).toISOString());
        assert.equal(reminderTime(choice('tomorrow-12'), now), new Date(2027, 0, 2, 12, 0).toISOString(), 'noon');
        assert.equal(reminderTime(choice('tomorrow-6'), new Date(2027, 0, 1, 0, 30)), new Date(2027, 0, 2, 6, 0).toISOString(), 'just after midnight: still the next day');
        assert.equal(reminderTime(choice('2d'), now), new Date(2027, 0, 3, 21, 30).toISOString());
        assert.equal(reminderTime(choice('7d'), now), new Date(2027, 0, 8, 21, 30).toISOString());
        assert.equal(reminderTime(choice('14d'), now), new Date(2027, 0, 15, 21, 30).toISOString());
        assert.equal(reminderTime(choice('28d'), now), new Date(2027, 0, 29, 21, 30).toISOString());
        assert.equal(reminderTime(choice('none'), now), undefined);
        assert.deepEqual(archiveMark(choice('none'), now), { at: now.toISOString() });
        const mark = archiveMark(choice('4h'), now);
        assert.deepEqual(mark, { at: now.toISOString(), remindAt: new Date(2027, 0, 2, 1, 30).toISOString() });
        assert.equal(reminderDue(mark, new Date(2027, 0, 2, 1, 29)), false);
        assert.equal(reminderDue(mark, new Date(2027, 0, 2, 1, 30)), true);
        assert.equal(reminderDue({ at: now.toISOString() }, new Date(2030, 0, 1)), false, 'no reminder: never due');
    });

    test('QARC-3: the order', () => {
        const m = (at: string, remindAt?: string): ArchiveMark => ({ at, ...(remindAt ? { remindAt } : {}) });
        const marks = [
            m('2027-01-01T10:00:00Z', '2027-01-05T00:00:00Z'), m('2027-01-01T09:00:00Z'), m('2027-01-01T11:00:00Z', '2027-01-02T00:00:00Z'),
            m('2027-01-01T12:00:00Z'),
        ];
        assert.deepEqual([...marks].sort(compareArchived).map((x) => x.remindAt ?? `none ${x.at}`), [
            'none 2027-01-01T12:00:00Z', 'none 2027-01-01T09:00:00Z', '2027-01-02T00:00:00Z', '2027-01-05T00:00:00Z',
        ]);
        assert.equal(nextReminder(marks), '2027-01-02T00:00:00Z');
        assert.equal(nextReminder([m('2027-01-01T09:00:00Z')]), undefined);
    });

    test('QARC-4: the note line', () => {
        const with4h: ArchiveMark = { at: '2027-01-01T10:00:00.000Z', remindAt: '2027-01-01T14:00:00.000Z' };
        assert.equal(archiveNoteLine(with4h), '[qa-archive 2027-01-01T10:00:00.000Z 2027-01-01T14:00:00.000Z]');
        assert.deepEqual(parseArchiveNoteLine(archiveNoteLine(with4h)), with4h);
        assert.deepEqual(parseArchiveNoteLine('[qa-archive 2027-01-01T10:00:00.000Z none]'), { at: '2027-01-01T10:00:00.000Z' });
        for (const other of ['[suggestion] why', 'qa-archive now none', '[qa-archive yesterday none]']) { assert.equal(parseArchiveNoteLine(other), undefined, other); }
        assert.deepEqual(parseArchiveMark({ at: with4h.at, remindAt: with4h.remindAt, x: 1 }), with4h);
        assert.equal(parseArchiveMark({ remindAt: with4h.remindAt }), undefined);
    });
});
