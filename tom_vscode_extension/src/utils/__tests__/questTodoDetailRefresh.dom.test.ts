/**
 * The todo panel's detail form while the user types and the todo changes on disk (todoedit1;
 * media/questTodoPanel/main.js — QUEST TODOS, the @WS Quest TODO section and the todo editor alike).
 *
 *   QTDR-1 the detail of the shown todo rendered again (the todo file changed on disk) while a decision field is
 *          being typed in: the focus and the caret stay in that field, its text stays, its decision stays open; the
 *          other fields take the new values from disk; the next save sends the typed text and the title and
 *          description as they are
 *   QTDR-2 a field with unsaved input keeps it although it has no focus; once its save is acknowledged, the next
 *          render takes the field from disk again
 *   QTDR-3 a list that briefly lacks the shown todo leaves a form with unsaved input as it is (a form without
 *          input is cleared, as before)
 *   QTDR-4 a save never sends an empty title or description the user did not edit (a render that emptied it);
 *          one the user emptied is sent
 *   QTDR-5 another todo shown starts clean: nothing of the previous todo's input reaches it
 */

/* eslint-disable @typescript-eslint/naming-convention -- `decision_needed` is the todo record's field */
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

interface Posted { type: string; updates?: Record<string, unknown> }

function setup(t: { after(fn: () => void): void }): { w: Win; posted: Posted[] } {
    const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Posted[] = [];
    w.vscode = { postMessage: (m: Posted) => { posted.push(m); }, getState: () => undefined, setState: () => undefined };
    w.eval('var qtViewConfig = {};\n' + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
    w.eval('qtCurrentQuestId = "q1"; qtCurrentFile = "all";');
    return { w, posted };
}

const todo = {
    id: 'wst2a', title: 'The vanished-names rule', description: 'Port the repository-wide half.', status: 'not-started',
    notes: 'first note', decisions: [{ summary: 'Which packages', decision_needed: '(a) all (b) by nature' }],
};

function field(w: Win, idx: number, name: string): Win {
    return w.document.querySelector(`[data-qt-decision-idx="${idx}"][data-qt-decision-field="${name}"]`);
}

/** Type `text` at the end of `el` as the user does: focus, value, caret, an input event. */
function type(w: Win, el: Win, text: string): void {
    el.focus();
    el.value += text;
    el.setSelectionRange(el.value.length, el.value.length);
    el.dispatchEvent(new w.Event('input', { bubbles: true }));
}

function waitSave(): Promise<void> { return new Promise((r) => setTimeout(r, 700)); }

function lastSave(posted: Posted[]): Record<string, unknown> {
    const saves = posted.filter((m) => m.type === 'qtSaveTodo');
    assert.ok(saves.length, 'a save was sent');
    return saves[saves.length - 1].updates ?? {};
}

describe('todo panel: the detail form while the todo changes on disk', () => {
    test('QTDR-1: focus, caret and the typed decision survive a render of the same todo', async (t) => {
        const { w, posted } = setup(t);
        w.qtHandleMessage({ type: 'qtTodoDetail', todo });
        // Open the decision and type into its Decision field.
        w.document.querySelector('.qt-decision-header[data-qt-decision-idx="0"]').dispatchEvent(new w.Event('click', { bubbles: true }));
        type(w, field(w, 0, 'decision'), '(b) driven by project nature');
        const el = field(w, 0, 'decision');
        el.setSelectionRange(4, 4);

        // The file changed on disk (another session wrote the notes): the detail arrives again.
        w.qtHandleMessage({ type: 'qtTodoDetail', todo: { ...todo, notes: 'second note' } });

        const after = field(w, 0, 'decision');
        assert.ok(after, 'the decision field is there');
        assert.equal(w.document.activeElement, after, 'the focus stays in the decision field');
        assert.equal(after.value, '(b) driven by project nature', 'the typed text stays');
        assert.equal(after.selectionStart, 4, 'the caret stays');
        assert.equal(w.document.querySelector('[data-qt-decision-body="0"]').classList.contains('hidden'), false, 'the decision stays open');
        assert.equal(w.document.getElementById('qt-d-notes').value, 'second note', 'a field not edited takes the disk value');
        assert.equal(w.document.getElementById('qt-d-title').value, todo.title);

        // Typing goes on in the decision field; the save carries everything.
        type(w, after, '.');
        await waitSave();
        const updates = lastSave(posted);
        assert.equal((updates.decisions as Array<{ decision?: string }>)[0].decision, '(b) driven by project nature.');
        assert.equal(updates.title, todo.title);
        assert.equal(updates.description, todo.description);
    });

    test('QTDR-2: unsaved input without focus is kept until its save is acknowledged', async (t) => {
        const { w } = setup(t);
        w.qtHandleMessage({ type: 'qtTodoDetail', todo });
        type(w, w.document.getElementById('qt-d-desc'), ' And the bracketed names.');
        w.document.getElementById('qt-d-desc').blur();
        w.qtHandleMessage({ type: 'qtTodoDetail', todo: { ...todo, notes: 'second note' } });
        assert.equal(w.document.getElementById('qt-d-desc').value, todo.description + ' And the bracketed names.');

        await waitSave();
        w.qtHandleMessage({ type: 'qtSaved', success: true, todoId: todo.id });
        w.qtHandleMessage({ type: 'qtTodoDetail', todo: { ...todo, description: 'Rewritten elsewhere.' } });
        assert.equal(w.document.getElementById('qt-d-desc').value, 'Rewritten elsewhere.', 'after the save the disk value shows');
    });

    test('QTDR-3: a list without the shown todo leaves a form being edited alone', (t) => {
        const { w } = setup(t);
        w.eval(`qtTodos = [${JSON.stringify({ id: todo.id, title: todo.title, status: todo.status })}]; qtSelectedTodoId = "${todo.id}";`);
        w.qtHandleMessage({ type: 'qtTodoDetail', todo });
        type(w, w.document.getElementById('qt-d-title'), ' (port)');
        w.qtHandleMessage({ type: 'qtTodos', todos: [], questId: 'q1', file: 'all' });
        assert.ok(w.document.getElementById('qt-d-title'), 'the form stays');
        assert.equal(w.document.getElementById('qt-d-title').value, todo.title + ' (port)');

        const fresh = setup(t).w;
        fresh.eval(`qtTodos = [${JSON.stringify({ id: todo.id, title: todo.title, status: todo.status })}]; qtSelectedTodoId = "${todo.id}";`);
        fresh.qtHandleMessage({ type: 'qtTodoDetail', todo });
        fresh.qtHandleMessage({ type: 'qtTodos', todos: [], questId: 'q1', file: 'all' });
        assert.equal(fresh.document.getElementById('qt-d-title'), null, 'a form without input is cleared');
    });

    test('QTDR-4: an empty title or description is sent only when the user emptied it', async (t) => {
        const { w, posted } = setup(t);
        w.qtHandleMessage({ type: 'qtTodoDetail', todo });
        // Something emptied the fields without the user (no input event), then a decision is typed.
        w.document.getElementById('qt-d-title').value = '';
        w.document.getElementById('qt-d-desc').value = '';
        w.document.querySelector('.qt-decision-header[data-qt-decision-idx="0"]').dispatchEvent(new w.Event('click', { bubbles: true }));
        type(w, field(w, 0, 'decision'), '(a)');
        await waitSave();
        let updates = lastSave(posted);
        assert.equal('title' in updates, false, 'an emptied title the user did not edit is not sent');
        assert.equal('description' in updates, false, 'nor an emptied description');

        const desc = w.document.getElementById('qt-d-desc');
        desc.focus();
        desc.value = '';
        desc.dispatchEvent(new w.Event('input', { bubbles: true }));
        await waitSave();
        updates = lastSave(posted);
        assert.equal(updates.description, '', 'a description the user emptied is sent');
    });

    test('QTDR-5: another todo starts clean', (t) => {
        const { w } = setup(t);
        w.qtHandleMessage({ type: 'qtTodoDetail', todo });
        type(w, w.document.getElementById('qt-d-desc'), ' typed');
        w.qtHandleMessage({ type: 'qtTodoDetail', todo: { id: 'other1', title: 'Other', description: 'Its own.', status: 'not-started' } });
        assert.equal(w.document.getElementById('qt-d-desc').value, 'Its own.');
        assert.notEqual(w.document.activeElement, w.document.getElementById('qt-d-desc'));
    });
});
