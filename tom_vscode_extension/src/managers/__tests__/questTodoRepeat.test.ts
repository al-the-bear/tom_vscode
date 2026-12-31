/**
 * Repeated todos through the writers, the walk and the controller (utils/todoRepeat.ts; the manager's
 * applyRepeatOnDone; queueStep3Utils; services/repeatedTodoController.ts).
 *
 *   QR-1 a repeated todo created with a rule keeps it; a rule outside the schema is refused, nothing written
 *   QR-2 set to completed, a repeated todo goes to waiting-for-repeat with next_repeat, repeat_count and a
 *        line in its notes; the completion facts are not written; a second time counts on
 *   QR-3 a manual rule waits without next_repeat; a rule that has ended (count) completes for good
 *   QR-4 the controller releases a due todo to not-started, leaves a later or manual one waiting
 *   QR-5 a `<prefix>*` walk runs a manual repeated todo that waits, once per walk; it never runs a timed one
 *        before it is due
 *   QR-6 null removes a rule
 *   QR-7 done, a repeated todo's due becomes the day of next_repeat (due_reminded gone), its `at` reminders move by
 *        the same step, every entry rings again; a manual one moves when repeated by hand, to that day
 */

/* eslint-disable @typescript-eslint/naming-convention -- field names are the todo schema's YAML keys (snake_case) */
import { describe, test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'todo-repeat-')));
installVscodeStub({ workspaceFolders: [tmpRoot] });

import { createTodoFromJson, findTodoById, listQuestIds, readAllTodos, updateTodoFromJson, todoJsonOf, todoFileFormOf } from '../questTodoManager.js';
import { createQuestTodoImpl, type QuestTodoToolsDeps, type QuestTodoFull } from '../../tools/quest-todo-tools.js';
import { releaseDueRepeatedTodos } from '../../services/repeatedTodoController.js';
import { pickNextTodoForIteration, walkableRepeatIds } from '../../utils/queueStep3Utils.js';
import { formatRepeatMoment } from '../../utils/todoRepeat.js';

const QUEST = 'repeatq';
const questDir = path.join(tmpRoot, '_ai', 'quests', QUEST);
const todoFile = path.join(questDir, `todos.${QUEST}.todo.yaml`);

const toFull = (t: { _sourceFile?: string } & Record<string, unknown>): QuestTodoFull => {
    const { _sourceFile, ...rest } = t;
    return { ...rest, sourceFile: _sourceFile } as QuestTodoFull;
};
const deps: QuestTodoToolsDeps = {
    store: {
        listFiles: () => [],
        listTodos: () => [],
        findById: (q, id) => { const t = findTodoById(q, id); return t ? toFull(todoFileFormOf(t) as never) : undefined; },
        create: (q, todo, file) => toFull(todoFileFormOf(createTodoFromJson(q, todo as never, file)) as never),
        update: (q, id, updates) => { const t = updateTodoFromJson(q, id, updates as never); return t ? toFull(todoFileFormOf(t) as never) : undefined; },
        move: () => undefined,
        delete: () => false,
    },
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = async (impl: Promise<string>): Promise<Record<string, any>> => JSON.parse(await impl);

beforeEach(() => {
    fs.rmSync(questDir, { recursive: true, force: true });
    fs.mkdirSync(questDir, { recursive: true });
});
after(() => { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* best effort */ } });

describe('repeated todos: writers, walk, controller', () => {
    test('QR-1: create with a rule', async () => {
        const ok = await call(createQuestTodoImpl(deps, { questId: QUEST, todo: { id: 'weekly1', description: 'Weekly status', repeat: { rule: 'weekly', weekdays: ['mon'], time: '09:00' } } }));
        assert.equal(ok.ok, true, JSON.stringify(ok));
        assert.deepEqual(todoFileFormOf(findTodoById(QUEST, 'weekly1'))?.repeat, { rule: 'weekly', weekdays: ['mon'], time: '09:00' });
        assert.match(fs.readFileSync(todoFile, 'utf8'), /repeat:\n\s+rule: weekly\n\s+weekdays:\n\s+- mon\n\s+time: "?09:00"?/);
        const bad = await call(createQuestTodoImpl(deps, { questId: QUEST, todo: { id: 'bad1', description: 'x', repeat: { rule: 'weekly' } as never } }));
        assert.equal(bad.ok, false);
        assert.match(bad.error, /repeat: `weekly` needs `weekdays`/);
        assert.equal(findTodoById(QUEST, 'bad1'), undefined);
    });

    test('QR-2: done, it waits for the next repetition', () => {
        createTodoFromJson(QUEST, { id: 'daily1', description: 'Daily check', status: 'in-progress', repeat: { rule: 'daily', time: '23:59' } } as never);
        const first = updateTodoFromJson(QUEST, 'daily1', { status: 'completed', completed_date: '2026-11-10', completed_by: 'alice' });
        assert.equal(first?.status, 'waiting-for-repeat');
        assert.equal(first?.repeatCount, 1);
        assert.match(first?.nextRepeat ?? '', /^\d{4}-\d{2}-\d{2}T23:59(Z|[+-]\d{2}:\d{2})$/);
        assert.equal(first?.completedDate, undefined);
        assert.equal(first?.completedBy, undefined);
        assert.match(first?.notes ?? '', /: done \(1\), next /);
        updateTodoFromJson(QUEST, 'daily1', { status: 'not-started' });
        const second = updateTodoFromJson(QUEST, 'daily1', { status: 'completed' });
        assert.equal(second?.repeatCount, 2);
        assert.equal((second?.notes ?? '').split('done (').length - 1, 2, 'one line per time');
    });

    test('QR-3: manual, and a rule that has ended', () => {
        createTodoFromJson(QUEST, { id: 'manual1', description: 'By hand', status: 'not-started', repeat: { rule: 'manual' } } as never);
        const manual = updateTodoFromJson(QUEST, 'manual1', { status: 'completed' });
        assert.equal(manual?.status, 'waiting-for-repeat');
        assert.equal(manual?.nextRepeat, undefined);
        createTodoFromJson(QUEST, { id: 'twice1', description: 'Twice', status: 'not-started', repeat: { rule: 'daily', count: 2 }, repeat_count: 1 } as never);
        const ended = updateTodoFromJson(QUEST, 'twice1', { status: 'completed', completed_date: '2026-11-10' });
        assert.equal(ended?.status, 'completed', 'the second time ends it');
        assert.equal(ended?.completedDate, '2026-11-10');
    });

    test('QR-4: the controller', () => {
        const now = new Date();
        const past = formatRepeatMoment(new Date(now.getTime() - 60_000));
        const future = formatRepeatMoment(new Date(now.getTime() + 3_600_000));
        createTodoFromJson(QUEST, { id: 'due1', description: 'Due', status: 'waiting-for-repeat', repeat: { rule: 'daily' }, next_repeat: past } as never);
        createTodoFromJson(QUEST, { id: 'later1', description: 'Later', status: 'waiting-for-repeat', repeat: { rule: 'daily' }, next_repeat: future } as never);
        createTodoFromJson(QUEST, { id: 'hand1', description: 'By hand', status: 'waiting-for-repeat', repeat: { rule: 'manual' } } as never);
        const port = {
            listQuestIds: () => listQuestIds(),
            // The controller reads the file form, as the live port gives it (services/repeatedTodoController.ts).
            readTodos: (q: string) => readAllTodos(q).map((t) => ({ ...todoJsonOf(t), id: t.id })),
            setStatus: (q: string, id: string, status: 'not-started') => updateTodoFromJson(q, id, { status }) !== undefined,
        };
        const result = releaseDueRepeatedTodos(port, now);
        assert.deepEqual(result.released.map((r) => [r.questId, r.todoId]), [[QUEST, 'due1']]);
        assert.equal(findTodoById(QUEST, 'due1')?.status, 'not-started');
        assert.equal(findTodoById(QUEST, 'due1')?.nextRepeat, past, 'the moment it was due stays: the schedule goes on from it');
        assert.equal(findTodoById(QUEST, 'later1')?.status, 'waiting-for-repeat');
        assert.equal(findTodoById(QUEST, 'hand1')?.status, 'waiting-for-repeat');
    });

    test('QR-5: a walk runs a manual repeated todo once', () => {
        const todos = [
            { id: 'walk1', status: 'completed' },
            { id: 'walk2', status: 'waiting-for-repeat', walkableRepeat: true },
            { id: 'walk3', status: 'waiting-for-repeat' },
            { id: 'walk4', status: 'not-started' },
        ];
        assert.equal(pickNextTodoForIteration('walk*', todos)?.id, 'walk2', 'the manual one waiting is walked');
        const ran = walkableRepeatIds({ repeatTodoId: 'walk2', repetitionAnswers: [{ key: 'walk1' }] });
        assert.deepEqual([...ran].sort(), ['walk1', 'walk2']);
        // The caller drops walkableRepeat for what the walk ran: the next pick is the not-started one.
        const after = todos.map((t) => (ran.has(t.id) ? { id: t.id, status: t.status } : t));
        assert.equal(pickNextTodoForIteration('walk*', after)?.id, 'walk4');
        assert.equal(pickNextTodoForIteration('walk*', [{ id: 'walk3', status: 'waiting-for-repeat' }]), undefined, 'a timed one waits for the controller');
    });

    test('QR-6: null removes a rule', () => {
        createTodoFromJson(QUEST, { id: 'rm1', description: 'x', status: 'not-started', repeat: { rule: 'manual' } } as never);
        updateTodoFromJson(QUEST, 'rm1', { repeat: null as never });
        assert.equal(findTodoById(QUEST, 'rm1')?.repeat, undefined);
        assert.doesNotMatch(fs.readFileSync(todoFile, 'utf8'), /^\s+repeat:/m);
    });

    test('QR-7: the due date and the reminders move with the repetition', () => {
        const day = (d: Date): string => formatRepeatMoment(d).slice(0, 10);
        const plusDays = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());
        const today = new Date();
        const oldDue = plusDays(new Date(today.getFullYear(), today.getMonth(), today.getDate(), 9), -1);
        createTodoFromJson(QUEST, {
            id: 'moves1', description: 'Daily with reminders', status: 'in-progress', repeat: { rule: 'daily', time: '09:00' },
            next_repeat: formatRepeatMoment(oldDue), due: day(oldDue), due_reminded: formatRepeatMoment(oldDue),
            reminders: [
                { before: 'PT1H', time: '09:00', acknowledged: '2026-01-01T00:00:00Z' },
                { at: formatRepeatMoment(plusDays(oldDue, -1)), acknowledged: '2026-01-01T00:00:00Z', snoozed_until: formatRepeatMoment(oldDue) },
            ],
        } as never);
        const done = updateTodoFromJson(QUEST, 'moves1', { status: 'completed' });
        assert.equal(done?.status, 'waiting-for-repeat');
        const next = new Date(done?.nextRepeat ?? '');
        const step = Math.round((new Date(next.getFullYear(), next.getMonth(), next.getDate()).getTime() - new Date(oldDue.getFullYear(), oldDue.getMonth(), oldDue.getDate()).getTime()) / 86400000);
        assert.equal(done?.due, day(next));
        assert.equal(done?.dueReminded, undefined);
        assert.deepEqual(todoFileFormOf(done)?.reminders, [
            { before: 'PT1H', time: '09:00' },
            { at: formatRepeatMoment(plusDays(oldDue, step - 1)) },
        ]);
        assert.doesNotMatch(fs.readFileSync(todoFile, 'utf8'), /acknowledged|snoozed_until|due_reminded/);

        createTodoFromJson(QUEST, {
            id: 'manual2', description: 'By hand', status: 'in-progress', repeat: { rule: 'manual' },
            due: '2026-01-05', due_reminded: '2026-01-05T09:00Z', reminders: [{ at: '2026-01-04T09:00Z', acknowledged: '2026-01-04T09:00:00Z' }],
        } as never);
        const waiting = updateTodoFromJson(QUEST, 'manual2', { status: 'completed' });
        assert.equal(waiting?.due, '2026-01-05', 'a manual rule moves nothing when done');
        assert.equal(waiting?.reminders?.[0]?.acknowledged, '2026-01-04T09:00:00Z');
        const back = updateTodoFromJson(QUEST, 'manual2', { status: 'not-started' });
        assert.equal(back?.due, day(new Date()), 'repeated by hand: the due is that day');
        assert.equal(back?.dueReminded, undefined);
        assert.equal(back?.reminders?.length, 1);
        assert.equal(back?.reminders?.[0]?.acknowledged, undefined);
        const shift = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - new Date(2026, 0, 5).getTime()) / 86400000);
        const atBefore = new Date('2026-01-04T09:00Z');
        assert.equal(back?.reminders?.[0]?.at, formatRepeatMoment(plusDays(atBefore, shift)));
    });
});
