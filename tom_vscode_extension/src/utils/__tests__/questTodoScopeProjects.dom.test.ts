/**
 * The todo panel's project picker for `scope.projects` and `scope.project` (collab_execution 01a_cex8;
 * media/questTodoPanel/main.js, one script for @WS › Quest TODO, @TOM › QUEST TODOS, @TOM TODO › TODO and the todo
 * editor), in a JSDOM running the real script, and the host's side of it.
 *
 *   TSPD-1 the scope popup asks the host for the todo's quest's project choices (qtGetProjectChoices); the picker lists
 *          them with language and path, a duplicate name marked, filtered by name, path or language
 *   TSPD-2 scope.projects: checking and unchecking choices sets the chips, OK saves them (qtSaveTodo) and the scope
 *          summary shows them again; an unknown and an ambiguous stored name are flagged on their chips
 *   TSPD-3 scope.project: a select of the listed names (a duplicate once, with its paths), the stored value kept and
 *          marked when not listed, saved separately from scope.projects (no longer the first of them); a scope
 *          emptied in the popup is saved as null (removed)
 *   TSPD-4 the host answers qtGetProjectChoices from the quest's listing (listQuestProjects); the QuickPick is gone
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const media = (...p: string[]): string => readFileSync(join(ROOT, 'media', ...p), 'utf-8');
const src = (...p: string[]): string => readFileSync(join(ROOT, 'src', ...p), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const CHOICES = [
    { name: 'tom_core', path: 'tom_ai/core/tom_core', language: 'dart', duplicate: false },
    { name: 'tom_ext', path: 'ext/tom_ext', language: 'typescript', duplicate: false },
    { name: 'utils', path: 'app/utils', language: 'dart', duplicate: true },
    { name: 'utils', path: 'lib/utils', language: 'dart', duplicate: true },
];

function setup(t: { after(fn: () => void): void }, scope?: Record<string, unknown>): { w: Win; d: Win; posted: Win[] } {
    const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    w.vscode = { postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined };
    w.eval('var qtViewConfig = {};\n' + media('shared', 'mdOverlay.js') + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
    w.eval("qtCurrentQuestId = 'q1';");
    w.qtRenderDetail({ id: 'a1', title: 'A', status: 'not-started', _sourceFile: 'todos.q1.todo.yaml', ...(scope ? { scope } : {}) });
    w.document.getElementById('qt-scope-edit-btn').click();
    return { w, d: w.document, posted };
}
const answer = (w: Win): void => w.qtHandleMessage({ type: 'qtProjectChoices', questId: 'q1', root: '/ws', projects: CHOICES });
const choiceBoxes = (d: Win): Win[] => [...d.querySelectorAll('[data-qt-project-choice]')];
const chips = (d: Win): string[] => [...d.querySelectorAll('#qt-p-scope-projects [data-qt-scope-proj]')].map((c: Win) => c.dataset.qtScopeProj);
const lastSave = (posted: Win[]): Win => posted.filter((m) => m.type === 'qtSaveTodo').pop();
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('the todo panel: the project picker', () => {
    test('TSPD-1: the choices of the todo\'s quest, filtered', (t) => {
        const { w, d, posted } = setup(t);
        assert.deepEqual(posted.filter((m) => m.type === 'qtGetProjectChoices').map((m) => m.questId), ['q1']);
        answer(w);
        d.getElementById('qt-p-scope-projects-pick').click();
        assert.equal(d.getElementById('qt-p-scope-project-picker').classList.contains('hidden'), false);
        const labels = [...d.querySelectorAll('.qt-project-choice')].map((l: Win) => l.textContent.replace(/\s+/g, ' ').trim());
        assert.deepEqual(labels, ['tom_core dart tom_ai/core/tom_core', 'tom_ext typescript ext/tom_ext', 'utils dart app/utils', 'utils dart lib/utils']);
        assert.equal(d.querySelectorAll('.qt-project-choice-dup').length, 2, 'a duplicate name shows its path marked');
        const filter = d.getElementById('qt-p-scope-project-filter');
        filter.value = 'typescript';
        filter.dispatchEvent(new w.Event('input'));
        assert.deepEqual(choiceBoxes(d).map((b) => b.dataset.qtProjectChoice), ['tom_ext']);
        filter.value = 'lib/';
        filter.dispatchEvent(new w.Event('input'));
        assert.deepEqual(choiceBoxes(d).map((b) => b.dataset.qtProjectChoice), ['utils']);
    });

    test('TSPD-2: scope.projects picked, saved and shown again; flagged names', async (t) => {
        const { w, d, posted } = setup(t, { projects: ['tom_core', 'gone'] });
        answer(w);
        assert.deepEqual(chips(d), ['tom_core', 'gone']);
        const flagged = [...d.querySelectorAll('#qt-p-scope-projects .qt-proj-flagged')].map((c: Win) => [c.dataset.qtScopeProj, c.title]);
        assert.deepEqual(flagged, [['gone', 'Not in the project listing of /ws']]);
        d.getElementById('qt-p-scope-projects-pick').click();
        const box = (name: string): Win => choiceBoxes(d).find((b) => b.dataset.qtProjectChoice === name);
        assert.equal(box('tom_core').checked, true);
        box('tom_ext').checked = true;
        box('tom_ext').dispatchEvent(new w.Event('change'));
        box('utils').checked = true;
        box('utils').dispatchEvent(new w.Event('change'));
        box('tom_core').checked = false;
        box('tom_core').dispatchEvent(new w.Event('change'));
        assert.deepEqual(chips(d), ['gone', 'tom_ext', 'utils']);
        assert.match(d.querySelector('[data-qt-scope-proj="utils"]').title, /Names 2 projects: app\/utils, lib\/utils/);
        // Both projects named utils are checked: the todo claims them all.
        assert.deepEqual(choiceBoxes(d).filter((b) => b.dataset.qtProjectChoice === 'utils').map((b) => b.checked), [true, true]);
        d.getElementById('qt-p-scope-ok').click();
        await wait(1200);
        assert.deepEqual(lastSave(posted).updates.scope, { projects: ['gone', 'tom_ext', 'utils'] });
        assert.match(d.querySelector('[data-qt-section-body="scope"]').textContent, /projects: gone, tom_ext, utils/);
        // Shown again in a new popup.
        d.getElementById('qt-scope-edit-btn').click();
        assert.deepEqual(chips(d), ['gone', 'tom_ext', 'utils']);
    });

    test('TSPD-3: scope.project as its own select', async (t) => {
        const { w, d, posted } = setup(t, { project: 'old_one', projects: ['tom_core'] });
        answer(w);
        const sel = d.getElementById('qt-p-scope-project');
        assert.deepEqual([...sel.options].map((o: Win) => [o.value, o.textContent]), [
            ['', '(none)'],
            ['tom_core', 'tom_core — dart'],
            ['tom_ext', 'tom_ext — typescript'],
            ['utils', 'utils — app/utils, lib/utils'],
            ['old_one', 'old_one (not in the project listing)'],
        ]);
        assert.equal(sel.value, 'old_one');
        sel.value = 'tom_ext';
        sel.dispatchEvent(new w.Event('change'));
        d.getElementById('qt-p-scope-ok').click();
        await wait(1200);
        assert.deepEqual(lastSave(posted).updates.scope, { projects: ['tom_core'], project: 'tom_ext' });
        assert.match(d.querySelector('[data-qt-section-body="scope"]').textContent, /projects: tom_core, project: tom_ext/);
        // Cleared: none of the two left, the scope goes.
        d.getElementById('qt-scope-edit-btn').click();
        const sel2 = d.getElementById('qt-p-scope-project');
        sel2.value = '';
        sel2.dispatchEvent(new w.Event('change'));
        d.querySelector('[data-qt-scope-proj-rm="tom_core"]').click();
        d.getElementById('qt-p-scope-ok').click();
        await wait(1200);
        assert.equal(lastSave(posted).updates.scope, null, 'a scope the todo had is removed');
    });

    test('TSPD-4: the host\'s side', () => {
        const handler = src('handlers', 'questTodoPanel-handler.ts');
        assert.match(handler, /case 'qtGetProjectChoices': \{[\s\S]*?await listQuestProjects\(qid\)[\s\S]*?projectPickerChoices\(listing\.projects\)/);
        assert.doesNotMatch(handler, /qtPickProjects/, 'the QuickPick is replaced by the panel\'s picker');
        assert.doesNotMatch(media('questTodoPanel', 'main.js'), /qtPickProjects|qtPickedProjects/);
    });
});
