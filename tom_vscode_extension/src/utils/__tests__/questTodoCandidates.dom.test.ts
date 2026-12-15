/**
 * The todo panel and release planning (media/questTodoPanel/main.js, release_cycles 08a_rcy5).
 *
 *   QTC-1 the default filter: the rows the host marks `candidate_hidden` are hidden; the *Candidates and change sets*
 *         toggle shows how many and shows them; its state is kept with the panel's and restored; no rows to hide, no
 *         toggle
 *   QTC-2 a reveal of a hidden todo turns the toggle on (`qtShowCandidates`)
 *   QTC-3 the release menu button on the rows that have it (a quest with products), posting the todo; none in a quest
 *         without products
 */

/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys */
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

function setup(t: { after(fn: () => void): void }): { w: Win; posted: Win[] } {
    const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    w.vscode = { postMessage: (m: Win) => posted.push(m), getState: () => undefined, setState: () => undefined };
    w.eval('var qtViewConfig = {};\n' + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
    return { w, posted };
}

const todos = [
    { id: 'cand_alon-tom-uam', title: 'Candidates of tom_uam', status: 'group', comprised_of: ['own1'], group_kind: 'candidates', candidate_hidden: true, sourceFile: 'uam/candidates.uam.todo.yaml' },
    { id: 'own1', title: 'Own one', status: 'not-started', product: 'tom_uam', candidate_hidden: true, release_menu: true, sourceFile: 'uam/todos.uam.todo.yaml' },
    { id: 'own2', title: 'Own two', status: 'not-started', release_menu: true, sourceFile: 'uam/todos.uam.todo.yaml' },
    { id: 'w1', title: 'Web', status: 'not-started', sourceFile: 'web/todos.web.todo.yaml' },
];

const ids = (w: Win): string[] => [...w.document.querySelectorAll('.qt-todo-item')].map((e: Win) => e.getAttribute('data-qt-id')).sort();

describe('todo panel: release planning', () => {
    test('QTC-1: the default filter and its toggle', (t) => {
        const { w, posted } = setup(t);
        w.eval(`qtTodos = ${JSON.stringify(todos)}; qtGroupByPrefix = false;`);
        w.qtRenderList();
        assert.deepEqual(ids(w), ['own2', 'w1'], 'hidden by default');
        const btn = w.document.getElementById('qt-btn-show-candidates');
        assert.equal(btn.style.display, '');
        assert.equal(btn.querySelector('.qt-candidates-count').textContent, '2');
        assert.match(btn.title, /2 hidden/);
        btn.dispatchEvent(new w.Event('click'));
        assert.equal(btn.getAttribute('aria-pressed'), 'true');
        assert.deepEqual(ids(w), ['cand_alon-tom-uam', 'own1', 'own2', 'w1']);
        assert.equal(btn.querySelector('.qt-candidates-count').textContent, '');
        assert.equal(posted.filter((m) => m.type === 'qtSaveState').pop().state.showCandidates, true, 'kept with the panel state');
        w.qtHandleMessage({ type: 'qtState', state: { showCandidates: false } });
        w.qtRenderList();
        assert.deepEqual(ids(w), ['own2', 'w1'], 'restored from the state');
        // Nothing to hide: no toggle.
        w.eval(`qtTodos = ${JSON.stringify(todos.filter((x) => !x.candidate_hidden))};`);
        w.qtRenderList();
        assert.equal(btn.style.display, 'none');
    });

    test('QTC-2: a reveal of a hidden todo turns the toggle on', (t) => {
        const { w } = setup(t);
        w.eval(`qtTodos = ${JSON.stringify(todos)}; qtGroupByPrefix = false;`);
        w.qtRenderList();
        w.qtHandleMessage({ type: 'qtShowCandidates', on: true });
        assert.ok(ids(w).includes('own1'));
        assert.equal(w.document.getElementById('qt-btn-show-candidates').getAttribute('aria-pressed'), 'true');
    });

    test('QTC-3: the release menu button', (t) => {
        const { w, posted } = setup(t);
        w.eval(`qtTodos = ${JSON.stringify(todos)}; qtGroupByPrefix = false; qtShowCandidates = true;`);
        w.qtRenderList();
        const withMenu = [...w.document.querySelectorAll('.qt-release-menu-btn')].map((b: Win) => b.dataset.qtReleaseMenu).sort();
        assert.equal(withMenu.length, 2, 'the rows of a quest with products');
        assert.equal(w.document.querySelector('.qt-todo-item[data-qt-id="w1"] .qt-release-menu-btn'), null, 'none in a quest without products');
        w.document.querySelector('.qt-todo-item[data-qt-id="own2"] .qt-release-menu-btn').dispatchEvent(new w.Event('click', { bubbles: true }));
        const menu = posted.filter((m) => m.type === 'qtReleaseMenu').pop();
        assert.deepEqual([menu.questId, menu.todoId], ['uam', 'own2']);
        assert.equal(posted.filter((m) => m.type === 'qtSelectTodo' || m.type === 'qtGetTodo').length, 0, 'the click does not select the row');
    });
});
