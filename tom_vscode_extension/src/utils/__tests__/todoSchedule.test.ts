/**
 * When a quest's todos act next (remindrun1; src/utils/todoSchedule.ts).
 *
 *   TSC-1 a todo's actions: a waiting repeat at `next_repeat`, a due date's reminder at the reminder time (none once
 *         reminded, none when closed), a `remind` schedule's next moment, a `reminders` entry (later while snoozed,
 *         none once acknowledged); in moment order, the earliest the next action
 *   TSC-2 when the check runs next: the earliest action to come, at once for one already due, never later than the
 *         longest wait, the longest wait with none; the longest wait's setting (default 60 minutes, at least 1)
 *   TSC-3 the text: `comes back 2027-01-04 09:00`, `reminder due now (since …)`
 */

/* eslint-disable @typescript-eslint/naming-convention -- field names are the todo schema's YAML keys (snake_case) */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { describeTodoAction, earliestTodoAction, nextCheckAt, nextTodoAction, todoActions, todoCheckMaxWaitMs, type ScheduledTodo } from '../todoSchedule.js';
import { formatRepeatMoment } from '../todoRepeat.js';

const local = (y: number, mo: number, d: number, h = 0, mi = 0): Date => new Date(y, mo - 1, d, h, mi);
const at = (y: number, mo: number, d: number, h = 0, mi = 0): string => formatRepeatMoment(local(y, mo, d, h, mi));
const HOUR = 3_600_000;

describe('when the todos act next', () => {
    test('TSC-1: a todo\'s actions', () => {
        const rep: ScheduledTodo = { id: 'r', status: 'waiting-for-repeat', repeat: { rule: 'weekly', weekdays: ['mon'] } as never, next_repeat: at(2027, 1, 4, 9) };
        assert.deepEqual(todoActions(rep).map((a) => [a.kind, a.at.getTime()]), [['repeat', local(2027, 1, 4, 9).getTime()]]);
        const due: ScheduledTodo = { id: 'd', status: 'not-started', due: '2027-01-10' };
        assert.deepEqual(todoActions(due, '08:30').map((a) => [a.kind, a.at.getTime()]), [['due', local(2027, 1, 10, 8, 30).getTime()]]);
        assert.deepEqual(todoActions({ ...due, due_reminded: '2027-01-10T08:30+01:00' }), [], 'reminded once');
        assert.deepEqual(todoActions({ ...due, status: 'completed' }), [], 'closed');
        const all: ScheduledTodo = {
            id: 'a', status: 'in-progress', due: '2027-01-10',
            remind: { rule: 'weekly', weekdays: ['mon'], time: '09:00' } as never, next_remind: at(2027, 1, 4, 9),
            reminders: [
                { at: '2027-01-08T09:00:00+01:00' },
                { at: '2027-01-03T09:00:00+01:00', snoozed_until: '2027-01-05T10:00:00+01:00' },
                { at: '2027-01-02T09:00:00+01:00', acknowledged: '2027-01-02T08:00:05Z' },
            ],
        };
        assert.deepEqual(todoActions(all).map((a) => a.kind), ['remind', 'reminder', 'reminder', 'due'], 'in moment order');
        assert.equal(todoActions(all)[1].at.toISOString(), '2027-01-05T09:00:00.000Z', 'a snoozed entry at its snooze');
        assert.equal(nextTodoAction(all)?.kind, 'remind');
        assert.equal(earliestTodoAction([due, rep, all])?.todoId, 'r');
        assert.equal(nextTodoAction({ id: 'x', status: 'not-started' }), undefined);
    });

    test('TSC-2: when the check runs next', () => {
        const now = local(2027, 1, 2, 12);
        const soon: ScheduledTodo = { id: 's', status: 'waiting-for-repeat', next_repeat: at(2027, 1, 2, 12, 30) };
        const late: ScheduledTodo = { id: 'l', status: 'waiting-for-repeat', next_repeat: at(2027, 1, 4, 9) };
        const gone: ScheduledTodo = { id: 'g', status: 'waiting-for-repeat', next_repeat: at(2027, 1, 1, 9) };
        assert.deepEqual(nextCheckAt([late, soon], now, HOUR), { at: local(2027, 1, 2, 12, 30), action: nextTodoAction(soon) }, 'the earliest to come');
        assert.equal(nextCheckAt([late, gone], now, HOUR).at.getTime(), now.getTime(), 'one already due: at once');
        assert.deepEqual(nextCheckAt([late], now, HOUR), { at: new Date(now.getTime() + HOUR) }, 'never later than the longest wait');
        assert.deepEqual(nextCheckAt([], now, HOUR), { at: new Date(now.getTime() + HOUR) }, 'none: the longest wait');
        assert.equal(todoCheckMaxWaitMs(undefined), 60 * 60_000);
        assert.equal(todoCheckMaxWaitMs(15), 15 * 60_000);
        assert.equal(todoCheckMaxWaitMs(0), 60 * 60_000, 'at least 1, else the default');
    });

    test('TSC-3: the text', () => {
        const now = local(2027, 1, 2, 12);
        assert.equal(describeTodoAction({ todoId: 'r', kind: 'repeat', at: local(2027, 1, 4, 9) }, now), 'comes back 2027-01-04 09:00');
        assert.equal(describeTodoAction({ todoId: 'r', kind: 'remind', at: local(2027, 1, 2, 9) }, now), 'reminder due now (since 2027-01-02 09:00)');
    });
});
