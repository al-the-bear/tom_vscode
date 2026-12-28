/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The TODOS panel's new-todo form holds only what it was given (qtnewform1; media/questTodoPanel/main.js), in a JSDOM
 * running the real script. The form once built its record from the form plus the todo last shown in the detail, so a
 * todo created after viewing a group became a group with the other todo's members.
 *
 *   TNF-1 a group todo with members, dependencies, blocked-by and a scope is shown, then the new-todo form: the created
 *         record (qtCreateTodo) has no comprised_of, dependencies, blocked_by or scope, and is no group
 *   TNF-2 what the new form is given is what it creates: dependencies, blocked-by, members — members make it a
 *         group (status `group`)
 *   TNF-3 an edit after the create (the created todo shown, its notes changed): the save (qtSaveTodo) carries none of
 *         the group's members, dependencies, blocked-by or scope (the lists sent empty, `[]`)
 *   TNF-4 (addtodo1) the host asks the id and the placement: Create is disabled until it answers (a second click posts
 *         nothing); cancelled, Create is usable again and the form keeps what it holds; Mass Add keeps its overlay and
 *         rows until the host says created, then closes it
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const media = (...p: string[]): string => readFileSync(join(ROOT, 'media', ...p), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(t: { after(fn: () => void): void }): { w: Win; d: Win; posted: Win[] } {
    const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    w.vscode = { postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined };
    w.eval('var qtViewConfig = {};\n' + media('shared', 'mdOverlay.js') + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
    w.eval("qtCurrentQuestId = 'q1';");
    return { w, d: w.document, posted };
}
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const set = (w: Win, id: string, value: string): void => {
    const el = w.document.getElementById(id);
    el.value = value;
    el.dispatchEvent(new w.Event('input', { bubbles: true }));
    el.dispatchEvent(new w.Event('change', { bubbles: true }));
};
const created = (posted: Win[]): Win => posted.filter((m) => m.type === 'qtCreateTodo').pop()?.todo;
const lastSave = (posted: Win[]): Win => posted.filter((m) => m.type === 'qtSaveTodo').pop()?.updates;

const GROUP = {
    id: 'tomuamg3_aloo-tom-core', title: 'Tom Core group', status: 'group', description: 'G', _sourceFile: 'todos.q1.todo.yaml',
    comprised_of: ['m1', 'm2', 'm3'], dependencies: ['d1'], blocked_by: ['b1'], scope: { projects: ['tom_core'] },
};

function createNew(w: Win, d: Win, extra: Record<string, string> = {}): void {
    w.qtShowNewTodoForm('gcpmeta1_alpf-pubsub-metadata-credential');
    set(w, 'qt-d-desc', 'A single todo.');
    for (const [id, value] of Object.entries(extra)) { set(w, id, value); }
    d.getElementById('qt-btn-create').click();
}

describe('the new-todo form', () => {
    test('TNF-1: nothing of the todo shown before', (t) => {
        const { w, d, posted } = setup(t);
        w.qtRenderDetail(GROUP);
        createNew(w, d);
        const todo = created(posted);
        assert.ok(todo, 'created');
        assert.equal(todo.id, 'gcpmeta1_alpf-pubsub-metadata-credential');
        for (const key of ['comprised_of', 'dependencies', 'blocked_by', 'scope']) { assert.equal(todo[key], undefined, key); }
        assert.equal(todo.status, 'not-started', 'no group');
        assert.equal(w.eval('qtDetailTodo'), null, 'the form edits no other todo');
    });

    test('TNF-2: what the form is given', (t) => {
        const { w, d, posted } = setup(t);
        w.qtRenderDetail(GROUP);
        createNew(w, d, { 'qt-d-deps': 'x1, x2', 'qt-d-blocked-by': 'q2/y1' });
        const single = created(posted);
        assert.deepEqual([single.dependencies, single.blocked_by, single.comprised_of, single.status], [['x1', 'x2'], ['q2/y1'], undefined, 'not-started']);
        createNew(w, d, { 'qt-d-members': 'n1, n2' });
        const group = created(posted);
        assert.deepEqual([group.comprised_of, group.status], [['n1', 'n2'], 'group'], 'members make it a group');
        assert.equal(group.dependencies, undefined);
    });

    test('TNF-3: an edit after the create', async (t) => {
        const { w, d, posted } = setup(t);
        w.qtRenderDetail(GROUP);
        createNew(w, d);
        const record = created(posted);
        // The host answers with the created todo; the detail shows it.
        w.qtHandleMessage({ type: 'qtCreated', success: true, questId: 'q1', todo: { ...record, _sourceFile: 'todos.q1.todo.yaml' } });
        set(w, 'qt-d-notes', 'Edited.');
        await wait(700);
        const save = lastSave(posted);
        assert.ok(save, 'saved');
        assert.equal(save.notes, 'Edited.');
        assert.equal(save.comprised_of, undefined, 'no members');
        // The detail form sends an empty list as [] (the host removes the field, or writes nothing when it never had it):
        // none of the group's dependencies or blocked-by.
        assert.deepEqual(save.dependencies, []);
        assert.deepEqual(save.blocked_by, []);
        assert.equal(save.scope, undefined);
        assert.equal(posted.filter((m) => m.type === 'qtSaveTodo').pop().todoId, record.id, 'saved into the new todo');
    });

    test('TNF-4: waiting for the pickers', (t) => {
        const { w, d, posted } = setup(t);
        createNew(w, d, { 'qt-d-title': 'Kept title' });
        const btn = d.getElementById('qt-btn-create');
        assert.equal(btn.disabled, true, 'disabled while the host asks');
        btn.click();
        assert.equal(posted.filter((m) => m.type === 'qtCreateTodo').length, 1, 'a second click posts nothing');
        w.qtHandleMessage({ type: 'qtCreated', success: false, cancelled: true });
        assert.equal(btn.disabled, false, 'usable again');
        assert.equal(d.getElementById('qt-d-desc').value, 'A single todo.', 'the form keeps its content');
        assert.equal(d.getElementById('qt-d-title').value, 'Kept title');
        // Mass Add: the overlay stays until created.
        w.qtShowMassAddOverlay();
        const overlay = d.getElementById('qt-mass-overlay');
        const row = d.querySelector('.qt-mass-row');
        row.querySelector('input[name="title"]').value = 'A line';
        d.getElementById('qt-mass-create').click();
        assert.equal(posted.filter((m) => m.type === 'qtMassCreate').length, 1);
        assert.ok(overlay.classList.contains('visible'), 'open while the host asks');
        assert.equal(d.getElementById('qt-mass-create').disabled, true);
        w.qtHandleMessage({ type: 'qtMassCreated', success: false, cancelled: true, count: 0 });
        assert.ok(overlay.classList.contains('visible'), 'cancelled: still open');
        assert.equal(d.querySelector('.qt-mass-row input[name="title"]').value, 'A line', 'its rows kept');
        assert.equal(d.getElementById('qt-mass-create').disabled, false);
        w.qtHandleMessage({ type: 'qtMassCreated', success: true, count: 1 });
        assert.equal(overlay.classList.contains('visible'), false, 'created: closed');
    });
});
