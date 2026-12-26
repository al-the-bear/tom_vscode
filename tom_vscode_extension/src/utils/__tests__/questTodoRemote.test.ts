/**
 * The Quest Todos View on the remote, its pure parts (utils/questTodoRemote.ts, utils/questQueueEntryMarks.ts; the idea
 * remote_control, part-todos).
 *
 *   QTRU-1 a quest's queue entry files read into the marks' items: the quest's files only (by name and by `meta.quest`),
 *          the main prompt's repeat count, todo pattern and run (or its process run), in queue order; an unreadable file
 *          skipped; the marks the todo list gets from them
 *   QTRU-2 the VS Code-only messages: a Markdown file to the remote MD Browser page, anything else of Open in editor and
 *          Open YAML only at the desk, a todo link to another quest to this page on that quest, the agent answer in the
 *          page (its editor mode the desk's)
 *   QTRU-3 the start from the URL: `?quest=` over the window's quest, `?todo=` (also `<quest>/<id>`); the view config
 *   QTRU-4 the run working on an in-progress todo (its process lane, else a queue item sending it) and the confirmation
 *          naming it
 */

/* eslint-disable @typescript-eslint/naming-convention -- queue entry YAML keys */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as YAML from 'yaml';

import { isQuestQueueEntryFile, questQueueEntryMarks } from '../questQueueEntryMarks.js';
import { todoQueueMarkEntries } from '../todoQueueMarks.js';
import {
    QUEST_TODO_REMOTE_MESSAGES, inProgressStatusConfirm, questTodoNavigateUrl, questTodoRemoteStart, questTodoRemoteViewConfig, runWorkingOnTodo,
} from '../questTodoRemote.js';

function entry(id: string, quest: string, main: Record<string, unknown>, meta: Record<string, unknown> = {}): string {
    return YAML.stringify({ meta: { id, quest, status: 'pending', created: '2026-12-26T10:00:00Z', 'main-prompt': 'm', ...meta }, 'prompt-queue': [{ id: 'm', type: 'main', ...main }] });
}

describe('the Quest Todos View on the remote: pure parts', () => {
    test('QTRU-1: the queue entry files of a quest', () => {
        assert.equal(isQuestQueueEntryFile('mbp_tom_261226_100000_q2.prompt.entry.queue.yaml', 'q2'), true);
        assert.equal(isQuestQueueEntryFile('mbp_tom_261226_100000-ab_q2.todo.entry.queue.yaml', 'q2'), true);
        assert.equal(isQuestQueueEntryFile('mbp_tom_261226_100000_q22.prompt.entry.queue.yaml', 'q2'), false);
        assert.equal(isQuestQueueEntryFile('mbp_tom_261226_100000_q2.prompt.queue.yaml', 'q2'), false);
        const items = questQueueEntryMarks([
            { fileName: 'h_w_261226_100002_q2.prompt.entry.queue.yaml', text: entry('i2', 'q2', { 'repeat-count': 'z*', 'process-run': { run: 'r1' } }, { 'queue-order-index': 2 }) },
            { fileName: 'h_w_261226_100001_q2.prompt.entry.queue.yaml', text: entry('i1', 'q2', { 'todo-id-pattern': 'z1', run: 'r2' }, { 'queue-order-index': 1, status: 'sending' }) },
            { fileName: 'h_w_261226_100003_q1.prompt.entry.queue.yaml', text: entry('o1', 'q1', { 'todo-id-pattern': 'z1' }) },
            { fileName: 'h_w_261226_100004_a_q2.prompt.entry.queue.yaml', text: entry('o2', 'a_q2', { 'todo-id-pattern': 'z1' }) },
            { fileName: 'h_w_261226_100005_q2.prompt.entry.queue.yaml', text: '{ not yaml: [' },
        ], 'q2');
        assert.deepEqual(items, [
            { id: 'i1', status: 'sending', createdAt: '2026-12-26T10:00:00Z', todoIdPattern: 'z1', run: 'r2' },
            { id: 'i2', status: 'pending', createdAt: '2026-12-26T10:00:00Z', repeatCount: 'z*', run: 'r1' },
        ]);
        const marks = todoQueueMarkEntries(items, [{ id: 'z1', status: 'not-started' }, { id: 'z2', status: 'not-started' }, { id: 'y1', status: 'not-started' }], { walks: true });
        assert.deepEqual([...marks.keys()].sort(), ['z1', 'z2']);
    });

    test('QTRU-2: the VS Code-only messages', () => {
        const deps = { relativeOf: (f: string) => (f.startsWith('/ws/') ? f.slice(4) : f.startsWith('/') ? undefined : f) };
        assert.equal(questTodoNavigateUrl({ type: 'qtOpenInEditor', path: 'doc/guide.md' }, deps), '/w/all/markdownBrowser?file=doc%2Fguide.md');
        assert.equal(questTodoNavigateUrl({ type: 'qtOpenInEditor', path: '/ws/a/b.MD' }, deps), '/w/all/markdownBrowser?file=a%2Fb.MD');
        assert.equal(questTodoNavigateUrl({ type: 'qtOpenInEditor', path: 'src/x.ts' }, deps), undefined, 'not Markdown: the desk');
        assert.equal(questTodoNavigateUrl({ type: 'qtOpenInEditor', path: '/elsewhere/x.md' }, deps), undefined, 'outside the workspace');
        assert.equal(questTodoNavigateUrl({ type: 'qtOpenInEditor', url: 'https://example.com' }, deps), undefined);
        assert.equal(questTodoNavigateUrl({ type: 'qtOpenYaml', questId: 'q1', file: 'todos.q1.todo.yaml' }, deps), undefined);
        assert.equal(questTodoNavigateUrl({ type: 'qtOpenTodoLink', questId: 'q2', todoId: 'z1' }, deps), '/w/all/questTodoPanel?quest=q2&todo=z1');
        assert.equal(questTodoNavigateUrl({ type: 'qtOpenTodoLink', questId: 'q2' }, deps), undefined);
        assert.equal(questTodoNavigateUrl({ type: 'qtShowAgentAnswer', todoId: 'z1' }, deps), null, 'the overlay: the session answers it');
        assert.equal(questTodoNavigateUrl({ type: 'qtShowAgentAnswer', todoId: 'z1', mode: 'editor' }, deps), undefined);
        assert.ok(QUEST_TODO_REMOTE_MESSAGES.includes('qtShowAgentAnswer'), 'what the session answers is on the allow-list');
        for (const t of ['qtWriteDecision', 'qtReleaseDecisions', 'qtSkipDecisions', 'qtQueueAsTodoItem', 'qtQueueTodoGroup', 'qtCompleteTodo']) {
            assert.ok(QUEST_TODO_REMOTE_MESSAGES.includes(t), t);
        }
        for (const t of ['qtDeleteTodo', 'qtTodoButton', 'qtCreateTodo', 'qtPopout', 'qtGetDoneNotification']) {
            assert.ok(!QUEST_TODO_REMOTE_MESSAGES.includes(t), `${t} is the desk's`);
        }
    });

    test('QTRU-3: the start from the URL', () => {
        assert.deepEqual(questTodoRemoteStart({}, 'q1'), { questId: 'q1' });
        assert.deepEqual(questTodoRemoteStart({}, 'default'), {});
        assert.deepEqual(questTodoRemoteStart({ quest: 'q2', todo: 'z1' }, 'q1'), { questId: 'q2', select: 'z1' });
        assert.deepEqual(questTodoRemoteStart({ todo: 'q3/x1' }, 'q1'), { questId: 'q3', select: 'x1' });
        assert.deepEqual(questTodoRemoteViewConfig({ questId: 'q2', select: 'z1' }), { mode: 'default', remote: true, scopeInstance: 'remote', questId: 'q2', select: 'z1' });
    });

    test('QTRU-4: an in-progress todo', () => {
        assert.equal(runWorkingOnTodo({ id: 'a1', status: 'in-progress', processes: [{ run: 'lane1' }] }, []), 'lane1');
        const items = [
            { id: 'i0', status: 'pending', todoIdPattern: 'a1', run: 'other' },
            { id: 'i1', status: 'sending', todoIdPattern: 'a1', run: 'r7' },
        ];
        assert.equal(runWorkingOnTodo({ id: 'a1', status: 'in-progress' }, items), 'r7');
        assert.equal(runWorkingOnTodo({ id: 'b1', status: 'in-progress' }, items), undefined);
        assert.deepEqual(inProgressStatusConfirm('a1', 'r7', 'cancelled', 'Set Cancelled'), {
            title: 'a1 is in progress: run r7 works on it. Mark it cancelled?',
            text: 'The running turn is not stopped: it goes on and may still write the todo.',
            confirmLabel: 'Set Cancelled',
        });
        assert.match(inProgressStatusConfirm('a1', undefined, 'completed', 'Complete').title, /a run works on it/);
    });
});
