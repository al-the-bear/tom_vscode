/**
 * The todo panel keys its selection, detail pane, stack and open state by quest and id (vscimpb177,
 * media/questTodoPanel/main.js): in a list of several quests two todos may share an id.
 *
 *   TSQ-1 two quests with a todo of the same id: a click marks only the clicked row; the detail request names
 *         that row's file (`<quest>/<file>`, which the host resolves in that quest)
 *   TSQ-2 the detail pane shows the clicked quest's record; its edits (autosave) and its Send / Queue buttons
 *         post that quest; the stack holds the row by its key and posts its own file
 *   TSQ-3 the state round-trips: the list loaded again keeps the selection on the same quest's row; a reveal with a
 *         bare id is read as the window's quest; a group todo's open state is its own quest's
 *   TSQ-4 a list of one quest keys by id as before (rows carry the bare id)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function media(...parts: string[]): string {
    return readFileSync(join(__dirname, '..', '..', '..', 'media', ...parts), 'utf-8');
}

function setup(t: { after(fn: () => void): void }): { w: Win; posted: Win[] } {
    const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    w.vscode = { postMessage: (m: Win) => { posted.push(JSON.parse(JSON.stringify(m))); }, getState: () => undefined, setState: () => undefined };
    w.eval('var qtViewConfig = {};\n' + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
    return { w, posted };
}

/** The same id in quests qa and qb, as the host lists several quests (`sourceFile` = `<quest>/<file>`). */
const TWO = [
    { id: 'x1', title: 'Alpha one', status: 'not-started', sourceFile: 'qa/todos.qa.todo.yaml' },
    { id: 'x1', title: 'Beta one', status: 'not-started', sourceFile: 'qb/todos.qb.todo.yaml' },
    { id: 'y1', title: 'Beta other', status: 'not-started', sourceFile: 'qb/todos.qb.todo.yaml' },
];

const send = (w: Win, data: unknown): void => { w.qtHandleMessage(data); };
function multi(w: Win, todos: unknown[], windowQuest = 'qa'): void {
    w.eval(`qtScopeMulti = true; qtCurrentQuestId = '__all_quests__'; qtWindowQuestId = ${JSON.stringify(windowQuest)}; qtGroupByPrefix = false;`);
    send(w, { type: 'qtTodos', todos, questId: '__all_quests__', file: 'all', scoped: true });
}
const rows = (w: Win): Win[] => [...w.document.querySelectorAll('#qt-list-pane .qt-todo-item')];
const row = (w: Win, key: string): Win => rows(w).find((r: Win) => r.getAttribute('data-qt-id') === key);
const selectedKeys = (w: Win): string[] => rows(w).filter((r: Win) => r.classList.contains('selected')).map((r: Win) => r.getAttribute('data-qt-id'));
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('todo panel: selection by quest and id', () => {
    test('TSQ-1: a click marks only its own row', (t) => {
        const { w, posted } = setup(t);
        multi(w, TWO);
        assert.deepEqual(rows(w).map((r: Win) => r.getAttribute('data-qt-id')).sort(), ['qa/x1', 'qb/x1', 'qb/y1']);
        posted.length = 0;
        row(w, 'qb/x1').click();
        assert.deepEqual(selectedKeys(w), ['qb/x1'], 'the qa row with the same id is not marked');
        const get = posted.find((m) => m.type === 'qtGetTodo');
        assert.deepEqual({ todoId: get.todoId, sourceFile: get.sourceFile }, { todoId: 'x1', sourceFile: 'qb/todos.qb.todo.yaml' });
        row(w, 'qa/x1').click();
        assert.deepEqual(selectedKeys(w), ['qa/x1']);
        assert.equal(posted.filter((m) => m.type === 'qtGetTodo').pop().sourceFile, 'qa/todos.qa.todo.yaml');
    });

    test('TSQ-2: the detail pane, its edits and the stack', async (t) => {
        const { w, posted } = setup(t);
        multi(w, TWO);
        row(w, 'qb/x1').click();
        send(w, { type: 'qtTodoDetail', todo: { id: 'x1', title: 'Beta one', description: 'b', status: 'not-started', _sourceFile: 'todos.qb.todo.yaml', _resolvedQuestId: 'qb' }, questId: '__all_quests__' });
        assert.equal(w.document.getElementById('qt-d-title').value, 'Beta one', 'qb\'s record');
        posted.length = 0;
        w.eval('qtAutoSave()');
        await wait(1200);
        const save = posted.find((m) => m.questId !== undefined && m.todoId === 'x1' && /save|update/i.test(m.type));
        assert.ok(save, `a save was posted: ${JSON.stringify(posted.map((m) => m.type))}`);
        assert.equal(save.questId, 'qb', 'the edit goes to qb\'s todo');
        posted.length = 0;
        const sendBtn = w.document.querySelector('.qt-todo-btn');
        assert.ok(sendBtn, 'the detail has its Send / Queue buttons');
        sendBtn.click();
        assert.equal(posted.find((m) => m.type === 'qtTodoButton').questId, 'qb', 'Send / Queue name qb');
        assert.equal(w.document.querySelector('.qt-id-edit-btn'), null, 'renaming is offered in a list of one quest only');
        // The stack: the qb row by its key, its own file in the payload.
        w.eval("qtToggleStack('qb/x1', false)");
        assert.equal(row(w, 'qb/x1').querySelector('.qt-stack-circle').classList.contains('stacked'), true);
        assert.equal(row(w, 'qa/x1').querySelector('.qt-stack-circle').classList.contains('stacked'), false, 'the qa row is not stacked');
        assert.deepEqual(JSON.parse(JSON.stringify(w.qtStackPayload())), [{ todoId: 'x1', sourceFile: 'qb/todos.qb.todo.yaml' }]);
    });

    test('TSQ-3: the state round-trips', (t) => {
        const { w } = setup(t);
        multi(w, TWO, 'qb');
        row(w, 'qb/x1').click();
        send(w, { type: 'qtTodos', todos: [...TWO].reverse(), questId: '__all_quests__', file: 'all', scoped: true });
        assert.deepEqual(selectedKeys(w), ['qb/x1'], 'the list loaded again (another order) keeps qb\'s row selected');
        // A reveal with a bare id: the window's quest (qb), not the first row with that id.
        w.eval("qtSelectedTodoId = '';");
        send(w, { type: 'qtPendingSelect', state: { todoId: 'x1' } });
        send(w, { type: 'qtTodos', todos: TWO, questId: '__all_quests__', file: 'all', scoped: true });
        assert.deepEqual(selectedKeys(w), ['qb/x1'], 'a bare id is read as the window\'s quest');
        assert.equal(w.qtTodoByKey('x1').title, 'Beta one');
        // A group todo's open state is its own quest's: two groups `g1` in qa and qb.
        const groups = [
            { id: 'g1', title: 'Group A', status: 'group', comprised_of: ['m1'], sourceFile: 'qa/todos.qa.todo.yaml' },
            { id: 'm1', title: 'member A', status: 'not-started', sourceFile: 'qa/todos.qa.todo.yaml' },
            { id: 'g1', title: 'Group B', status: 'group', comprised_of: ['m1'], sourceFile: 'qb/todos.qb.todo.yaml' },
            { id: 'm1', title: 'member B', status: 'not-started', sourceFile: 'qb/todos.qb.todo.yaml' },
        ];
        assert.equal(w.qtTodoGroupKey(w.qtKeyOf(groups[0])), 'todogroup:qa/g1');
        assert.notEqual(w.qtTodoGroupKey(w.qtKeyOf(groups[0])), w.qtTodoGroupKey(w.qtKeyOf(groups[2])), 'each group todo has its own open state');
    });

    test('TSQ-4: a list of one quest keys by id', (t) => {
        const { w, posted } = setup(t);
        w.eval("qtScopeMulti = false; qtCurrentQuestId = 'qa'; qtGroupByPrefix = false;");
        send(w, { type: 'qtTodos', todos: [{ id: 'x1', title: 'Alpha one', status: 'not-started', sourceFile: 'todos.qa.todo.yaml' }], questId: 'qa', file: 'all' });
        assert.deepEqual(rows(w).map((r: Win) => r.getAttribute('data-qt-id')), ['x1']);
        row(w, 'x1').click();
        assert.deepEqual(selectedKeys(w), ['x1']);
        assert.equal(w.eval('qtSelectedTodoId'), 'x1');
        const get = posted.filter((m) => m.type === 'qtGetTodo').pop();
        assert.deepEqual({ questId: get.questId, todoId: get.todoId, sourceFile: get.sourceFile }, { questId: 'qa', todoId: 'x1', sourceFile: 'todos.qa.todo.yaml' });
    });
});
