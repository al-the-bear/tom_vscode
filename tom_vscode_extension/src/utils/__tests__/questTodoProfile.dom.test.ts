/**
 * The todo panel's Profile field, Chat variables list and profile chip (vscimpb174; media/questTodoPanel/main.js),
 * in a JSDOM running the real script, and the host's side of them (questTodoPanel-handler.ts).
 *
 *   TPD-1 the view asks for the window's profiles (qtGetProfiles); the detail form's Profile select lists (run default),
 *         each profile with its model, and a stored profile the window does not have, marked; a change saves it ('' for
 *         (run default))
 *   TPD-2 the Chat variables list: the todo's variables as name = value rows and its restore flag; add, edit and remove
 *         a row, untick "Put them back": the save carries {values, restore: false}; no rows and restore: null (removed)
 *   TPD-3 the new-todo form has both; Create sends them
 *   TPD-4 a row's chip: the profile's short name with its model in the tooltip; red when the window has no such profile;
 *         none without a profile
 *   TPD-5 the bar's profile button: shown with a selected todo or a stack; a click posts qtSetStackProfile with the stack
 *   TPD-6 the host: answers qtProfiles; Send, Guide me and Queue use the todo's profile and refuse a missing one naming
 *         the todo; the stack's profile is set through a pick ((run default) removes it); the list rows carry `profile`
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { todoListItem } from '../todoListItem.js';

const ROOT = join(__dirname, '..', '..', '..');
const media = (...p: string[]): string => readFileSync(join(ROOT, 'media', ...p), 'utf-8');
const src = (...p: string[]): string => readFileSync(join(ROOT, 'src', ...p), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(t: { after(fn: () => void): void }): { w: Win; posted: Win[] } {
    const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    w.vscode = { postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined };
    w.eval('var qtViewConfig = {};\n' + media('shared', 'mdOverlay.js') + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
    w.eval("qtCurrentQuestId = 'q1';");
    w.qtHandleMessage({ type: 'qtProfiles', profiles: [{ id: 'sdk', name: 'SDK', model: 'claude-test' }, { id: 'strong', name: 'Opus strong reasoning', model: 'claude-opus' }] });
    return { w, posted };
}
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const saves = (posted: Win[]): Win[] => posted.filter((m) => m.type === 'qtSaveTodo');

describe('the todo panel: profile and chat variables', () => {
    test('TPD-1: the Profile field', async (t) => {
        const { w, posted } = setup(t);
        assert.ok(posted.some((m) => m.type === 'qtGetProfiles'), 'the view asks for the profiles');
        w.qtRenderDetail({ id: 'a1', title: 'A', status: 'not-started', profile: 'gone', _sourceFile: 'todos.q1.todo.yaml' });
        const sel = w.document.getElementById('qt-d-profile');
        assert.deepEqual([...sel.options].map((o: Win) => [o.value, o.textContent]), [
            ['', '(run default)'], ['sdk', 'SDK — claude-test'], ['strong', 'Opus strong reasoning — claude-opus'], ['gone', 'gone (not in this window\'s configuration)'],
        ]);
        assert.equal(sel.value, 'gone');
        assert.match(sel.title, /before the queue item's profile and the run's default/);
        posted.length = 0;
        sel.value = 'strong';
        sel.dispatchEvent(new w.Event('change'));
        await wait(700);
        assert.equal(saves(posted).at(-1).updates.profile, 'strong');
        sel.value = '';
        sel.dispatchEvent(new w.Event('change'));
        await wait(700);
        assert.equal(saves(posted).at(-1).updates.profile, '', '(run default) clears it');
    });

    test('TPD-2: the Chat variables list', async (t) => {
        const { w, posted } = setup(t);
        w.qtRenderDetail({ id: 'a1', title: 'A', status: 'not-started', chat_variables: { values: { reviewer: 'alice' } }, _sourceFile: 'todos.q1.todo.yaml' });
        const box = w.document.getElementById('qt-d-chatvars');
        const rows = (): Win[] => [...box.querySelectorAll('.qt-chatvar-row')];
        assert.deepEqual(rows().map((r) => [r.querySelector('.qt-cv-name').value, r.querySelector('.qt-cv-value').value]), [['reviewer', 'alice']]);
        assert.equal(w.document.getElementById('qt-d-chatvar-restore').checked, true);
        posted.length = 0;
        w.document.getElementById('qt-d-chatvar-add').click();
        const added = rows()[1];
        added.querySelector('.qt-cv-name').value = 'depth';
        added.querySelector('.qt-cv-name').dispatchEvent(new w.Event('input', { bubbles: true }));
        added.querySelector('.qt-cv-value').value = 'full';
        added.querySelector('.qt-cv-value').dispatchEvent(new w.Event('input', { bubbles: true }));
        added.querySelector('.qt-cv-value').dispatchEvent(new w.Event('change', { bubbles: true }));
        const restore = w.document.getElementById('qt-d-chatvar-restore');
        restore.checked = false;
        restore.dispatchEvent(new w.Event('change'));
        await wait(700);
        assert.deepEqual(saves(posted).at(-1).updates.chat_variables, { values: { reviewer: 'alice', depth: 'full' }, restore: false });
        // Remove both, tick it again: removed.
        rows()[0].querySelector('.qt-cv-remove').click();
        rows()[0].querySelector('.qt-cv-remove').click();
        restore.checked = true;
        restore.dispatchEvent(new w.Event('change'));
        await wait(700);
        assert.equal(saves(posted).at(-1).updates.chat_variables, null);
    });

    test('TPD-3: the new-todo form', (t) => {
        const { w, posted } = setup(t);
        w.qtShowNewTodoForm('n1_a');
        w.document.getElementById('qt-d-desc').value = 'do it';
        w.document.getElementById('qt-d-profile').value = 'sdk';
        w.document.getElementById('qt-d-chatvar-add').click();
        const row = w.document.querySelector('#qt-d-chatvars .qt-chatvar-row');
        row.querySelector('.qt-cv-name').value = 'k';
        row.querySelector('.qt-cv-name').dispatchEvent(new w.Event('input', { bubbles: true }));
        row.querySelector('.qt-cv-value').value = 'v';
        row.querySelector('.qt-cv-value').dispatchEvent(new w.Event('input', { bubbles: true }));
        w.document.getElementById('qt-btn-create').click();
        const created = posted.find((m) => m.type === 'qtCreateTodo');
        assert.deepEqual([created.todo.profile, created.todo.chat_variables], ['sdk', { values: { k: 'v' } }]);
    });

    test('TPD-4: a row\'s chip', (t) => {
        const { w } = setup(t);
        w.eval(`qtTodos = ${JSON.stringify([
            { id: 'r1_a', title: 'strong one', status: 'not-started', profile: 'strong', sourceFile: 'todos.q1.todo.yaml' },
            { id: 'r2_a', title: 'gone one', status: 'not-started', profile: 'gone', sourceFile: 'todos.q1.todo.yaml' },
            { id: 'r3_a', title: 'plain', status: 'not-started', sourceFile: 'todos.q1.todo.yaml' },
        ])};`);
        w.qtExpandAllGroups();
        const chip = (id: string): Win => w.document.querySelector(`[data-qt-id="${id}"] .qt-profile-chip`);
        assert.equal(chip('r1_a').textContent, 'Opus strong r…', 'its short name');
        assert.match(chip('r1_a').title, /Done with profile Opus strong reasoning \(claude-opus\)/);
        assert.ok(chip('r1_a').querySelector('.codicon-hubot'));
        assert.ok(chip('r2_a').classList.contains('missing'));
        assert.match(chip('r2_a').title, /no such profile/);
        assert.equal(chip('r3_a'), null);
    });

    test('TPD-5: the bar\'s profile button', (t) => {
        const { w, posted } = setup(t);
        w.eval(`qtTodos = ${JSON.stringify([{ id: 'r1_a', title: 'one', status: 'not-started', sourceFile: 'todos.q1.todo.yaml' }, { id: 'r2_a', title: 'two', status: 'not-started', sourceFile: 'todos.q1.todo.yaml' }])};`);
        w.qtRenderList();
        const btn = w.document.getElementById('qt-btn-set-profile');
        assert.ok(btn.querySelector('.codicon-hubot'));
        w.eval("qtStack = [{ id: 'r1_a', sourceFile: 'todos.q1.todo.yaml' }, { id: 'r2_a', sourceFile: 'todos.q1.todo.yaml' }]; qtUpdateArchiveButtons();");
        posted.length = 0;
        btn.click();
        const m = posted.find((x) => x.type === 'qtSetStackProfile');
        assert.deepEqual(m.todos.map((x: Win) => x.todoId), ['r1_a', 'r2_a']);
    });

    test('TPD-6: the host', () => {
        const host = src('handlers', 'questTodoPanel-handler.ts');
        assert.match(host, /case 'qtGetProfiles':\s*\/\/[^\n]*\n\s*post\(\{ type: 'qtProfiles', profiles: todoPanelProfiles\(\) \}\);/);
        assert.match(host, /const missingProfile = todoProfileMissing\(todo\);\s*if \(missingProfile\) \{\s*vscode\.window\.showErrorMessage\(missingProfile\);/, 'refused naming the todo');
        assert.match(host, /\.\.\.\(todo\.profile \? \{ profileId: todo\.profile \} : \{\}\),/, 'Send and Guide me with it');
        assert.match(host, /todoIdPattern: todo\.id,\s*\.\.\.\(todo\.profile \? \{ anthropicProfileId: todo\.profile \} : \{\}\),/, 'Queue with it');
        assert.match(host, /case 'qtSetStackProfile':[\s\S]{0,1500}\(run default\)[\s\S]{0,1500}updateTodoRecordInFile\(fp, todoId, \{ profile: pick\.value \|\| null \}\)/);
        assert.match(host, /Todo \$\{todo\.id\} names the profile "\$\{todo\.profile\}", which this window's configuration does not have/);
        assert.equal(todoListItem({ id: 'x', profile: 'strong' }, 'f').profile, 'strong', 'the list rows carry it');
        assert.equal('profile' in todoListItem({ id: 'x' }, 'f'), false);
    });
});
