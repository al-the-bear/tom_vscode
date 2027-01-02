/**
 * The todo check every quest window runs by itself (remindrun1; managers/timerEngine.ts, services/todoScheduleCheck.ts,
 * utils/todoSchedule.ts), on real todo files in a sandbox quest without any timed entry; the notifications collected.
 *
 *   TEC-1 an old `repeated-todos` controller entry is migrated away at load (the file written without it): nothing
 *         runs twice; the other entries stay
 *   TEC-2 with the global timer switch off, a check releases the due `waiting-for-repeat` todo and sends the due
 *         `due`, `remind` and `reminders` reminders, each once: a second check sends nothing
 *   TEC-3 the check plans itself: it fires by itself at the moment a todo acts (the timer still off), and with
 *         nothing to come it waits the longest wait
 *   TEC-4 two windows of one quest at the same moment: the reminder goes out once
 *   TEC-5 the Timed Requests view's line (last run, why, what it did, the next one) and Check now's summary
 */

/* eslint-disable @typescript-eslint/naming-convention -- field names are the todo schema's YAML keys (snake_case) */
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_270102_remindrun1_check-')));
const QUEST = 'tq';
fs.mkdirSync(path.join(ROOT, '.tom'), { recursive: true });
fs.writeFileSync(path.join(ROOT, '.tom', 'tom_root.yaml'), 'version: 1\n');
fs.mkdirSync(path.join(ROOT, '_ai', 'quests', QUEST), { recursive: true });
fs.writeFileSync(path.join(ROOT, '_ai', 'quests', QUEST, `overview.${QUEST}.md`), '# TQ\n');
const stub = installVscodeStub({ workspaceFolders: [ROOT] });
(stub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(ROOT, `${QUEST}.code-workspace`), scheme: 'file' };

import { createTodo, findTodoById, markDueReminded, markReminderEntrySent, markRemindSent, readAllTodos, updateTodo } from '../questTodoManager.js';
import { TimerEngine } from '../timerEngine.js';
import { getPanelFilePath } from '../../utils/panelYamlStore.js';
import { formatRepeatMoment } from '../../utils/todoRepeat.js';
import { runTodoCheck, type TodoCheckPort } from '../../services/todoScheduleCheck.js';
import { todoCheckLine, todoCheckSummary } from '../../handlers/timedRequestsEditor-handler.js';

const local = (y: number, mo: number, d: number, h = 0, mi = 0): Date => new Date(y, mo - 1, d, h, mi);
const at = (y: number, mo: number, d: number, h = 0, mi = 0): string => formatRepeatMoment(local(y, mo, d, h, mi));

/** A port on the real todo manager, the notifications collected in `sent`. */
function port(sent: string[]): TodoCheckPort {
    return {
        repeat: {
            listQuestIds: () => [QUEST],
            readTodos: (q) => readAllTodos(q) as never,
            setStatus: (q, id, status) => !!updateTodo(q, id, { status } as never),
        },
        reminders: {
            readTodos: (q) => readAllTodos(q) as never,
            markReminded: (q, id, due, stamp) => markDueReminded(q, id, due, stamp),
            markRemindSent: (q, id, expected, now) => markRemindSent(q, id, expected, now),
            markReminderEntrySent: (q, id, index, entry, now) => markReminderEntrySent(q, id, index, entry, now),
            notify: (message) => { sent.push(message); },
        },
        dueTime: () => '09:00',
    };
}

const sent: string[] = [];
const HOUR = 3_600_000;
TimerEngine.setTodoCheckSeamForTests({ quest: () => QUEST, port: () => port(sent), maxWaitMs: () => HOUR });

// An old controller entry beside a prompt entry, written before the window starts.
const timedFile = getPanelFilePath('timed')!;
fs.mkdirSync(path.dirname(timedFile), { recursive: true });
fs.writeFileSync(timedFile, [
    'timerActivated: true', 'schedule: []', 'groups: []', 'entries:',
    '  - id: old-controller', '    kind: repeated-todos', '    enabled: true', '    template: "(None)"', '    originalText: Repeated todos',
    '    scheduleMode: interval', '    intervalMinutes: 15', '    status: active',
    '  - id: p1', '    enabled: false', '    template: "(None)"', '    originalText: a prompt', '    scheduleMode: interval', '    intervalMinutes: 30', '    status: paused', '',
].join('\n'));
TimerEngine.init({ subscriptions: [] } as never);
const te = TimerEngine.instance;
// The check at window start runs on the real clock; these tests drive it with their own.
clearTimeout((te as unknown as { _startupCheck: ReturnType<typeof setTimeout> })._startupCheck);

after(() => {
    TimerEngine.setTodoCheckSeamForTests(undefined);
    te.dispose();
    stub.restore();
    fs.rmSync(ROOT, { recursive: true, force: true });
});

describe('the todo check of a quest window', () => {
    test('TEC-1: an old controller entry is migrated away', async () => {
        assert.deepEqual(te.entries.map((e) => e.id), ['p1'], 'the controller entry is gone, the prompt entry stays');
        await new Promise((r) => setTimeout(r, 100));
        const text = fs.readFileSync(timedFile, 'utf8');
        assert.doesNotMatch(text, /repeated-todos/, 'written without it');
        assert.match(text, /id: p1/);
    });

    test('TEC-2: the timer off, a check releases and rings each once', async () => {
        te.timerActivated = false;
        createTodo(QUEST, { id: 'r1', title: 'Weekly review', description: 'x', status: 'waiting-for-repeat', repeat: { rule: 'daily' }, next_repeat: at(2027, 1, 4, 9) } as never);
        createTodo(QUEST, { id: 'd1', title: 'Due', description: 'x', status: 'not-started', due: '2027-01-04' } as never);
        createTodo(QUEST, { id: 'm1', title: 'Chase', description: 'x', status: 'in-progress', remind: { rule: 'daily', time: '09:00', count: 3 }, next_remind: at(2027, 1, 4, 9) } as never);
        createTodo(QUEST, { id: 'e1', title: 'Once', description: 'x', status: 'not-started', reminders: [{ at: at(2027, 1, 4, 9) }] } as never);
        const now = local(2027, 1, 4, 9, 5);
        const first = await te.runTodoCheck(now, 'test');
        assert.deepEqual(first.released, [`${QUEST}/r1`]);
        assert.deepEqual([...first.reminded].sort(), [`${QUEST}/d1`, `${QUEST}/e1`, `${QUEST}/m1`]);
        assert.equal(findTodoById(QUEST, 'r1')?.status, 'not-started', 'it came back');
        assert.equal(sent.length, 3, 'one notification per todo');
        const second = await te.runTodoCheck(now, 'again');
        assert.deepEqual([second.released, second.reminded], [[], []], 'nothing twice');
        assert.equal(sent.length, 3);
    });

    test('TEC-3: the check plans itself', async () => {
        assert.equal(te.timerActivated, false, 'the timer is still off');
        // Nothing to come: the longest wait.
        (te as unknown as { _todoCheck: object })._todoCheck = {};
        const now = new Date();
        te.planTodoCheck(now);
        assert.equal(te.todoCheck.nextAction, undefined);
        assert.ok(Math.abs(Date.parse(te.todoCheck.nextAt!) - (now.getTime() + HOUR)) < 2_000, 'the longest wait');
        // A repetition due now: the planned check fires by itself and releases it.
        createTodo(QUEST, { id: 'r2', title: 'Due now', description: 'x', status: 'waiting-for-repeat', repeat: { rule: 'daily' }, next_repeat: formatRepeatMoment(new Date(Date.now() - 60_000)) } as never);
        te.planTodoCheck(new Date());
        assert.equal((te.todoCheck as { nextAction?: { todoId: string } }).nextAction?.todoId, 'r2');
        await new Promise((r) => setTimeout(r, 2_500));
        assert.equal(findTodoById(QUEST, 'r2')?.status, 'not-started', 'released by the planned check, the timer off');
        assert.equal(te.todoCheck.lastReason, 'repeat of r2');
    });

    test('TEC-4: two windows of one quest ring once', async () => {
        createTodo(QUEST, { id: 'd2', title: 'Both windows', description: 'x', status: 'not-started', due: '2027-01-05' } as never);
        const a: string[] = [];
        const b: string[] = [];
        const now = local(2027, 1, 5, 9, 1);
        const [x, y] = await Promise.all([runTodoCheck(QUEST, port(a), now), runTodoCheck(QUEST, port(b), now)]);
        const d2 = [...x.reminded, ...y.reminded].filter((id) => id === `${QUEST}/d2`);
        assert.equal(d2.length, 1, 'd2 reminded by one window');
        assert.equal([...a, ...b].filter((m) => m.includes('todo d2')).length, 1, 'one notification for d2');
    });

    test('TEC-5: the view\'s line and Check now', () => {
        const line = todoCheckLine({
            last: { at: '2027-01-04T08:05:00.000Z', released: ['tq/r1'], reminded: ['tq/d1'], failed: [] },
            lastReason: 'Check now',
            nextAt: local(2027, 1, 5, 9).toISOString(),
            nextAction: { todoId: 'd2', kind: 'due', at: local(2027, 1, 5, 9).toISOString() },
        }, local(2027, 1, 4, 10));
        assert.equal(line.lastReason, 'Check now');
        assert.equal(line.lastSummary, 'Todo check: 1 repeated todo back to not-started (tq/r1); 1 reminder sent (tq/d1).');
        assert.equal(line.nextFor, 'd2: due reminder 2027-01-05 09:00');
        assert.equal(todoCheckSummary({ at: '', released: [], reminded: [], failed: [] }), 'Todo check: nothing due.');
    });
});
