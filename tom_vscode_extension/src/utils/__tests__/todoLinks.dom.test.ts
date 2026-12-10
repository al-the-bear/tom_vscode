/**
 * Todo id links to the @TOM TODO panel (pefix6, media/shared/todoLinks.js) in the Prompt Queue editor, and the todo
 * panel taking the reveal in a list of several quests (media/questTodoPanel/main.js qtPendingSelect).
 *
 *   TL-1 a GROUP item: the group todo in its header, the todo being worked on and every member id are links that
 *        carry the walk's quest; a click posts `revealTodo` with quest and id (and does not open the item)
 *   TL-2 the blocked hint links each blocker (`<quest>/<id>`), the `todos …` chip each todo id (not a `prefix*`)
 *   TL-3 the todo panel showing several quests: a reveal of `beta/x1` keeps the scope and selects beta's row, not
 *        alpha's of the same id, and asks for its detail
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const media = (...parts: string[]): string => readFileSync(join(__dirname, '..', '..', '..', 'media', ...parts), 'utf-8');

function editor(t: { after(fn: () => void): void }, items: unknown[]): { w: Win; posted: Win[] } {
    const html = media('queueEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), setState: () => undefined, getState: () => ({}) });
    w.__INIT__ = {
        state: { items, autoSend: false, processRuns: ['default'], currentRun: 'default' },
        queueDefaultPickerHtml: '<select></select>', addFormPickerHtml: '<select></select>',
    };
    w.eval([media('shared', 'todoLinks.js'), media('shared', 'queueEntryUtils.js'), media('shared', 'queueEntryRenderFunctions.js'), media('shared', 'queueEntryMessageHandlers.js'), media('queueEditor', 'main.js')].join('\n;\n'));
    return { w, posted };
}

const base = { type: 'normal', template: '(None)', createdAt: '2026-11-19T10:00:00.000Z', run: 'default' };
const GROUP = {
    ...base, id: 'g', status: 'sending', originalText: 'walk', expandedText: 'walk', repeatCount: 'group:q1/grp1', repeatTodoId: 'm2',
    groupMembers: [
        { id: 'm1', status: 'completed', marker: 'sent', outcome: 'completed' },
        { id: 'm2', status: 'in-progress', marker: 'sending' },
    ],
};
const links = (el: Win): Array<[string, string]> => [...el.querySelectorAll('.todo-id-link')].map((a: Win) => [a.getAttribute('data-todo-link-quest'), a.getAttribute('data-todo-link')]);
const itemEl = (w: Win, id: string): Win => w.document.querySelector(`.queue-item[data-qid="${id}"]`);

describe('todo id links', () => {
    test('TOLI-1: a GROUP item', (t) => {
        const { w, posted } = editor(t, [GROUP]);
        const el = itemEl(w, 'g');
        assert.deepEqual(links(el.querySelector('.walk-info')), [['q1', 'grp1']], 'the group todo in the header');
        assert.ok(links(el).some(([q, id]) => q === 'q1' && id === 'm2'), 'the todo being worked on');
        assert.deepEqual(links(el.querySelector('.group-members')), [['q1', 'm1'], ['q1', 'm2']], 'every member');
        const a = el.querySelector('.group-members .todo-id-link');
        assert.match(a.getAttribute('title'), /Open todo q1\/m1 in the @TOM TODO panel/);
        posted.length = 0;
        a.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
        assert.deepEqual(posted, [{ type: 'revealTodo', quest: 'q1', id: 'm1' }], 'only the reveal is posted');
    });

    test('TOLI-2: the blocked hint and the todos chip', (t) => {
        const HELD = { ...base, id: 'h', status: 'todo-blocked', originalText: 'x', expandedText: 'x', todoIdPattern: 'tb1_x', blockedOn: 'todo tb1_x waits for beta/gate1 (in-progress), q1/gate2 (not found)', blockedActions: { canSkip: false, canRunAnyway: true } };
        const PLAIN = { ...base, id: 'p', status: 'pending', originalText: 'y', expandedText: 'y', todoIdPattern: 'ab1_x, cd*' };
        const { w } = editor(t, [HELD, PLAIN]);
        const badge = itemEl(w, 'h').querySelector('.todo-blocked-badge');
        assert.equal(badge.textContent, '[⛔ blocked by: beta/gate1 (in-progress), q1/gate2 (not found)]', 'the text as before');
        assert.deepEqual(links(badge), [['beta', 'gate1'], ['q1', 'gate2']]);
        const chip = itemEl(w, 'p').querySelector('.queue-todo-chip');
        assert.equal(chip.textContent, 'todos ab1_x, cd*', 'as written');
        assert.deepEqual(links(chip), [['', 'ab1_x']], 'an id links (the window\'s quest), a prefix* does not');
    });

    test('TOLI-3: the todo panel takes the reveal by quest and id', (t) => {
        const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
        const w = dom.window as Win;
        t.after(() => w.close());
        const posted: Win[] = [];
        w.vscode = { postMessage: (m: Win) => { posted.push(JSON.parse(JSON.stringify(m))); }, getState: () => undefined, setState: () => undefined };
        w.eval('var qtViewConfig = {};\n' + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
        w.eval("qtScopeMulti = true; qtCurrentQuestId = '__all_quests__'; qtWindowQuestId = 'alpha'; qtGroupByPrefix = false;");
        const list = { type: 'qtTodos', questId: '__all_quests__', file: 'all', scoped: true, todos: [
            { id: 'x1', title: 'Alpha one', status: 'not-started', sourceFile: 'alpha/todos.alpha.todo.yaml' },
            { id: 'x1', title: 'Beta one', status: 'not-started', sourceFile: 'beta/todos.beta.todo.yaml' },
        ] };
        w.qtHandleMessage(list);
        posted.length = 0;
        w.qtHandleMessage({ type: 'qtPendingSelect', state: { todoId: 'x1', questId: 'beta' } });
        assert.equal(w.eval('qtCurrentQuestId'), '__all_quests__', 'the scope is kept');
        assert.deepEqual(posted.find((m) => m.type === 'qtGetTodos'), { type: 'qtGetTodos', questId: '__all_quests__', file: 'all' });
        w.qtHandleMessage(list);
        const selected = [...w.document.querySelectorAll('#qt-list-pane .qt-todo-item.selected')].map((r: Win) => r.getAttribute('data-qt-id'));
        assert.deepEqual(selected, ['beta/x1'], 'beta\'s row, not alpha\'s');
        const get = posted.filter((m) => m.type === 'qtGetTodo').pop();
        assert.deepEqual({ todoId: get.todoId, sourceFile: get.sourceFile }, { todoId: 'x1', sourceFile: 'beta/todos.beta.todo.yaml' });
    });
});
