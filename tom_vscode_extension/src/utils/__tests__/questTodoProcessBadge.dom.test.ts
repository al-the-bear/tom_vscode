/**
 * The todo panel's process badge (02b_rcy3, 02b_rcy3za; media/questTodoPanel/main.js `qtProcessBadges`), in the row of
 * a todo that carries a process — the same webview serves QUEST TODOS, @TOM TODO's QUEST TODOS and the @WS Quest TODO tab.
 *
 *   QTPB-1 a row with `processBadges` shows one badge per process: its position text and light, its process in the
 *          tooltip; a row without shows none
 *   QTPB-2 a row of a scoped list of several quests (`__all_quests__`) shows its badge as well
 *   QTPB-3 a click on the badge posts `qtOpenProcess` with the todo, the process and its owner (Open process, pinned)
 *   QTPB-4 (rmcfollow1) another quest's badge (`quest`) is drawn with its light, names its quest in the tooltip and opens
 *          nothing here (its process runs in that quest's window)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

function media(...parts: string[]): string {
    return readFileSync(join(__dirname, '..', '..', '..', 'media', ...parts), 'utf-8');
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(t: { after(fn: () => void): void }): { w: Win; posted: Array<Record<string, unknown>> } {
    const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Array<Record<string, unknown>> = [];
    w.vscode = { postMessage: (m: Record<string, unknown>) => { posted.push(m); }, getState: () => undefined, setState: () => undefined };
    w.eval('var qtViewConfig = {};\n' + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
    return { w, posted };
}

const running = { process: 'todo_main', owner: '', text: 'Work › Work the todo', light: 'running', detail: '' };
const waiting = { process: 'review', owner: 'qa', text: 'waiting in lane r1, 1 item ahead', light: 'waiting', detail: '' };

describe('the todo panel: the process badge', () => {
    test('QTPB-1: one badge per process, with its position and light', (t) => {
        const { w } = setup(t);
        const row = w.document.createElement('div');
        row.innerHTML = w.qtRenderTodoRow({ id: 'ca1', title: 'Check A', status: 'in-progress', processBadges: [running, waiting] });
        const badges = row.querySelectorAll('.qt-process-badge');
        assert.equal(badges.length, 2);
        assert.ok(badges[0].classList.contains('light-running'));
        assert.equal(badges[0].textContent, 'Work › Work the todo');
        assert.match(badges[0].getAttribute('title'), /^The process todo_main: Work › Work the todo — click: Open process$/);
        assert.ok(badges[1].classList.contains('light-waiting'));
        assert.match(badges[1].getAttribute('title'), /The process review \(qa\)/);
        const plain = w.document.createElement('div');
        plain.innerHTML = w.qtRenderTodoRow({ id: 'cb2', title: 'No process', status: 'not-started' });
        assert.equal(plain.querySelector('.qt-process-badge'), null);
    });

    test('QTPB-2: a scoped list of several quests shows the badge', (t) => {
        const { w } = setup(t);
        const todos = [
            { id: 'ca1', title: 'Check A', status: 'in-progress', sourceFile: 'q1/todos.q1.todo.yaml', processBadges: [running] },
            { id: 'ca2', title: 'Other quest', status: 'not-started', sourceFile: 'q2/todos.q2.todo.yaml' },
        ];
        w.eval(`qtCurrentQuestId = '__all_quests__'; qtScopeMulti = true; qtTodos = ${JSON.stringify(todos)};`);
        w.qtExpandAllGroups();
        w.qtRenderList();
        const badges = w.document.querySelectorAll('.qt-process-badge');
        assert.equal(badges.length, 1, 'the row of the window quest carries its badge');
        assert.equal(badges[0].getAttribute('data-qt-open-process'), 'ca1');
    });

    test('QTPB-3: a click opens the process, pinned', (t) => {
        const { w, posted } = setup(t);
        w.eval(`qtCurrentQuestId = 'q1'; qtTodos = ${JSON.stringify([{ id: 'ca1', title: 'Check A', status: 'in-progress', processBadges: [waiting] }])};`);
        w.qtExpandAllGroups();
        w.qtRenderList();
        const badge = w.document.querySelector('.qt-process-badge');
        assert.ok(badge, 'the badge is drawn');
        badge.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        assert.deepEqual(JSON.parse(JSON.stringify(posted.filter((m) => m.type === 'qtOpenProcess'))), [{ type: 'qtOpenProcess', todoId: 'ca1', process: 'review', owner: 'qa' }]);
    });

    test('QTPB-4: another quest\'s badge is shown, not opened here', (t) => {
        const { w, posted } = setup(t);
        const foreign = { process: 'design', owner: '', text: 'Draft › Write · needs you', light: 'needs-you', detail: 'the run lane2 of q2: waiting for user', quest: 'q2' };
        const todos = [{ id: 'z3', title: 'Z3', status: 'in-progress', sourceFile: 'q2/todos.q2.todo.yaml', processBadges: [foreign] }];
        w.eval(`qtCurrentQuestId = '__all_quests__'; qtScopeMulti = true; qtTodos = ${JSON.stringify(todos)};`);
        w.qtExpandAllGroups();
        w.qtRenderList();
        const badge = w.document.querySelector('.qt-process-badge');
        assert.ok(badge, 'drawn');
        assert.ok(badge.classList.contains('light-needs-you'));
        assert.equal(badge.textContent, 'Draft › Write · needs you');
        assert.equal(badge.getAttribute('data-qt-open-process'), null, 'not an Open process target');
        assert.equal(badge.getAttribute('data-qt-process-quest'), 'q2');
        assert.match(badge.getAttribute('title'), /a process of q2: open it in its window/);
        badge.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        assert.deepEqual(posted.filter((m) => m.type === 'qtOpenProcess'), [], 'nothing opened here');
    });
});
