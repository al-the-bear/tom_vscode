/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The todo panel and the todo editor with the release model's fields (tom_todo_model 7, collab_execution 01a_cex6;
 * media/questTodoPanel/main.js, one script for @WS › Quest TODO, @TOM › QUEST TODOS, @TOM TODO › TODO and the todo
 * editor), in a JSDOM running the real script, and the host's side of them.
 *
 *   TRF-1 the Release section's fields, Work analysis and After done's Finished prompt: shown from the todo, each edit
 *         saved (qtSaveTodo), the saved values shown again (round trip); a field emptied is cleared, one never set
 *         is not written; Product and Work type list the quest's products and processes (qtReleaseChoices)
 *   TRF-2 Resources: a short form or a glob is refused in the form, the notation and older forms are saved
 *   TRF-3 a group with phases: Phases in the form (saved as lists) and phase sub-headers among its members in the list
 *   TRF-4 a reference entry: its row shows the record's title with the record's quest (and a deleted record as such);
 *         its detail is the record read-only, marked with the record's quest, with only Remove (qtDeleteTodo)
 *   TRF-5 processes: one with its position (phase › step), one with its status and history; read-only
 *   TRF-6 a body by its type: a TomSpecs fragment's readable rendition, Markdown
 *   TRF-7 a failed todo: its icon, its chip, `failed` among the statuses and the filter, counted with decision-needed
 *   TRF-8 the release todo: one row (title, release, process position, light), a click opens the RELEASE TODOS editor
 *         (qtOpenReleaseTodos); its release phase todos are not listed; group kind, release phase and change item
 *         read-only in the form
 *   TRF-9 the host: list rows carry the keys and resolved pointers; the body view by type; Product / Work type choices;
 *         the save checks the release fields; tomAi.showReleaseTodos is executed (stubbed) when registered; a release
 *         todo's row carries its revisioning mode
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { processLine, todoListItem, withResolvedPointers, type TodoListItem } from '../todoListItem.js';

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
    w.qtHandleMessage({ type: 'qtReleaseChoices', questId: 'q1', products: [{ id: 'tom_uam', name: 'Tom UAM' }], processes: ['release_cycle', 'tom_specs'] });
    return { w, posted };
}
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const lastSave = (posted: Win[]): Win => posted.filter((m) => m.type === 'qtSaveTodo').pop();
const change = (w: Win, id: string, value: string): void => {
    const el = w.document.getElementById(id);
    el.value = value;
    el.dispatchEvent(new w.Event('change'));
    el.dispatchEvent(new w.Event('input'));
};

const FULL = {
    id: 'a1', title: 'A', status: 'not-started', _sourceFile: 'todos.q1.todo.yaml',
    work_analysis: 'How.', product: 'tom_uam', work_type: 'release_cycle', review: 'no_review', revisioning_mode: 'releasebranch-free',
    guidelines_text: 'Keep it stable.', resources: ['git://github.com/o/r#lib/'], on_done: { instructions: 'Report.', finished_prompt: 'Finished.' },
};

describe('the todo panel: the release model', () => {
    test('TRF-1: the fields, saved and shown again', async (t) => {
        const { w, posted } = setup(t);
        w.qtRenderDetail(FULL);
        const d = w.document;
        assert.deepEqual([...d.getElementById('qt-d-product').options].map((o: Win) => o.value), ['', 'tom_uam']);
        assert.deepEqual([...d.getElementById('qt-d-work-type').options].map((o: Win) => o.value), ['', 'release_cycle', 'tom_specs', 'none']);
        assert.deepEqual([...d.getElementById('qt-d-review').options].map((o: Win) => o.value), ['', 'review', 'no_review', 'default']);
        assert.deepEqual([...d.getElementById('qt-d-revisioning').options].map((o: Win) => o.value), ['', 'main', 'releasebranch-strict', 'releasebranch-free']);
        assert.equal(d.getElementById('qt-d-work-analysis').value, 'How.');
        assert.equal(d.getElementById('qt-od-finished').value, 'Finished.');
        // Description and Notes are plain rows; Work analysis is a section after them (tododetail1).
        const order = ['qt-d-desc', 'qt-d-notes', 'qt-d-work-analysis'].map((id) => d.getElementById(id));
        assert.ok(order[0].compareDocumentPosition(order[1]) & w.Node.DOCUMENT_POSITION_FOLLOWING);
        assert.ok(order[1].compareDocumentPosition(order[2]) & w.Node.DOCUMENT_POSITION_FOLLOWING);
        change(w, 'qt-d-review', 'review');
        change(w, 'qt-d-revisioning', 'main');
        change(w, 'qt-d-work-type', 'none');
        change(w, 'qt-d-guidelines-text', 'New text.');
        change(w, 'qt-d-work-analysis', 'How now.');
        change(w, 'qt-od-finished', 'Done prompt.');
        change(w, 'qt-d-product', '');
        await wait(700);
        const save = lastSave(posted).updates;
        assert.deepEqual(
            [save.review, save.revisioning_mode, save.work_type, save.guidelines_text, save.work_analysis, save.on_done.finished_prompt, save.product],
            ['review', 'main', 'none', 'New text.', 'How now.', 'Done prompt.', ''],
            'each edit saved; the product emptied is cleared',
        );
        // Round trip: the saved values shown again.
        w.qtRenderDetail({ ...FULL, ...save, product: undefined, on_done: save.on_done });
        assert.deepEqual(['qt-d-review', 'qt-d-revisioning', 'qt-d-work-type', 'qt-d-product'].map((id) => d.getElementById(id).value), ['review', 'main', 'none', '']);
        // A field never set and left empty is not written.
        w.qtRenderDetail({ id: 'b1', title: 'B', status: 'not-started' });
        change(w, 'qt-d-notes', 'n');
        await wait(700);
        const bare = lastSave(posted).updates;
        for (const k of ['product', 'work_type', 'review', 'revisioning_mode', 'guidelines_text', 'resources', 'phases']) { assert.equal(bare[k], undefined, k); }
    });

    test('TRF-2: resources checked in the form', async (t) => {
        const { w, posted } = setup(t);
        w.qtRenderDetail(FULL);
        posted.length = 0;
        change(w, 'qt-d-resources', 'tom_core');
        await wait(700);
        assert.match(w.document.getElementById('qt-d-resources-error').textContent, /short form/);
        assert.equal(lastSave(posted), undefined, 'a refused resource is not saved');
        change(w, 'qt-d-resources', 'git://github.com/o/r#lib/*.dart');
        assert.match(w.document.getElementById('qt-d-resources-error').textContent, /no globs/);
        change(w, 'qt-d-resources', 'git://github.com/o/r#lib/\nal-the-bear/tom_uam#lib/**\nnamed://release/x@1');
        await wait(700);
        assert.equal(w.document.getElementById('qt-d-resources-error').textContent, '');
        assert.deepEqual(lastSave(posted).updates.resources, ['git://github.com/o/r#lib/', 'al-the-bear/tom_uam#lib/**', 'named://release/x@1']);
    });

    test('TRF-3: phases in the form and the list', async (t) => {
        const { w, posted } = setup(t);
        w.qtRenderDetail({ id: 'g', title: 'G', status: 'group', comprised_of: ['m1', 'm2', 'm3'], phases: [['m1'], ['m2', 'm3']] });
        assert.equal(w.document.getElementById('qt-d-phases').value, 'm1\nm2, m3');
        change(w, 'qt-d-phases', 'm2\nm1, m3');
        await wait(700);
        assert.deepEqual(lastSave(posted).updates.phases, [['m2'], ['m1', 'm3']]);
        assert.equal(w.qtRenderDetail({ id: 'x', title: 'X', status: 'not-started' }), undefined);
        assert.equal(w.document.getElementById('qt-d-phases'), null, 'no phases on a todo that is no group');
        // The list: the group opened shows its members under phase sub-headers.
        const member = (id: string): Win => ({ id, title: id, status: 'not-started', sourceFile: 'todos.q1.todo.yaml' });
        w.qtTodos = [
            { id: 'g', title: 'G', status: 'group', comprised_of: ['m1', 'm2', 'm3'], phases: [['m1'], ['m2', 'm3']], group_members: ['m1', 'm2', 'm3'].map((r) => ({ ref: r, quest: 'q1', id: r, found: true, status: 'not-started' })), sourceFile: 'todos.q1.todo.yaml' },
            member('m1'), member('m2'), member('m3'),
        ];
        w.eval("qtToggleGroup(qtTodoGroupKey(qtKeyOf(qtTodos[0])))");
        w.eval('qtRenderList(); qtExpandAllGroups(); qtRenderList();');
        const seq = [...w.document.querySelectorAll('.qt-todogroup-members > *')].map((el: Win) => (el.classList.contains('qt-phase-header') ? el.textContent : el.getAttribute('data-qt-id') || el.getAttribute('data-qt-member-ref')));
        assert.deepEqual(seq.filter(Boolean), ['Phase 1', 'm1', 'Phase 2', 'm2', 'm3']);
    });

    test('TRF-4: a reference entry', async (t) => {
        const { w, posted } = setup(t);
        w.qtTodos = [
            { id: 'p1', title: 'The record', status: 'in-progress', ref: 'q2/p1', record_quest: 'q2', sourceFile: 'todos.q1.todo.yaml' },
            { id: 'p2', title: 'Gone', status: 'cancelled', ref: 'q2/p2', record_quest: 'q2', ref_state: 'deleted', sourceFile: 'todos.q1.todo.yaml' },
        ];
        w.eval('qtRenderList(); qtExpandAllGroups(); qtRenderList();');
        const chips = [...w.document.querySelectorAll('.qt-pointer-chip')].map((c: Win) => [c.textContent, c.className]);
        assert.deepEqual(chips, [['q2', 'qt-pointer-chip'], ['q2 · deleted', 'qt-pointer-chip deleted']]);
        w.qtRenderDetail({ id: 'p1', ref: 'q2/p1', _pointer: true, _recordQuest: 'q2', title: 'The record', status: 'in-progress', description: 'Its description.', _sourceFile: 'todos.q1.todo.yaml',
            processes: [{ process: 'negotiation', status: 'sent' }] });
        const d = w.document;
        assert.match(d.querySelector('.qt-pointer-banner').textContent, /reference entry to q2\/p1 — the record lives in quest q2/);
        assert.equal(d.getElementById('qt-d-status'), null, 'no editable field');
        assert.ok([...d.querySelectorAll('.qt-pointer-detail input, .qt-pointer-detail textarea')].every((el: Win) => el.readOnly));
        assert.ok(d.querySelector('#qt-processes'), 'its record\'s processes shown');
        posted.length = 0;
        d.getElementById('qt-btn-remove-pointer').click();
        assert.deepEqual(posted.map((m) => [m.type, m.todoId]), [['qtDeleteTodo', 'p1']]);
    });

    test('TRF-5 and TRF-6: processes and the body', (t) => {
        const { w } = setup(t);
        w.qtRenderDetail({
            id: 'a1', title: 'A', status: 'in-progress',
            processes: [
                { process: 'release_cycle', run: 'rel', position: { levels: [{ process: 'release_cycle', phase: 'plan', step: 'scope' }] } },
                { process: 'negotiation', owner: 'tom_core', status: 'refused', history: [{ status: 'sent', at: '2026-12-07' }, { status: 'refused', at: '2026-12-08T08:00Z', by: 'user' }] },
            ],
            body_type: 'application/vnd.tom.tomspecs.fragment+yaml', _bodyView: { kind: 'readable', text: '## Export\n\nThe export API.' },
        });
        const d = w.document;
        const lines = [...d.querySelectorAll('.qt-process-line')].map((l: Win) => l.textContent.trim());
        assert.deepEqual(lines, ['release_cycle plan › scope run rel', 'negotiation@tom_core refused']);
        assert.deepEqual([...d.querySelectorAll('.qt-process-history li')].map((l: Win) => l.textContent), ['refused — 2026-12-08 08:00Z (user)', 'sent — 2026-12-07']);
        assert.equal(d.querySelectorAll('#qt-processes input, #qt-processes select').length, 0, 'read-only');
        // Open process (02b_rcy3) is the one button: a process with a position opens the PROCESS view pinned to it.
        const open = [...d.querySelectorAll('#qt-processes button')];
        assert.deepEqual(open.map((b: Win) => [b.className, b.getAttribute('data-qt-open-process'), b.getAttribute('data-qt-process-id')]), [['icon-btn qt-open-process-btn', 'a1', 'release_cycle']]);
        assert.match(d.querySelector('.qt-body-type').textContent, /fragment\+yaml — readable rendition/);
        assert.equal(d.querySelector('.qt-body').textContent, '## Export\n\nThe export API.');
        w.qtRenderDetail({ id: 'a2', title: 'B', status: 'not-started', body_type: 'text/markdown', _bodyView: { kind: 'markdown', text: '# Hi' } });
        assert.match(d.querySelector('.qt-body-type').textContent, /text\/markdown — Markdown/);
    });

    test('TRF-7: a failed todo', (t) => {
        const { w } = setup(t);
        w.qtTodos = [{ id: 'f1', title: 'Failed one', status: 'failed', sourceFile: 'todos.q1.todo.yaml' }, { id: 'd1', title: 'Decide', status: 'decision-needed', sourceFile: 'todos.q1.todo.yaml' }];
        w.eval('qtRenderList(); qtExpandAllGroups(); qtRenderList();');
        const row = w.document.querySelector('[data-qt-id="f1"]');
        assert.equal(row.querySelector('.status-icon').textContent, '❗');
        assert.ok(row.classList.contains('status-failed'));
        assert.equal(row.querySelector('.qt-failed-chip').textContent, 'failed');
        assert.match(w.qtGroupDecisionMark({ todos: w.qtTodos }), /❓2/, 'counted with decision-needed');
        w.qtRenderDetail({ id: 'f1', title: 'F', status: 'failed' });
        assert.equal(w.document.getElementById('qt-d-status').value, 'failed');
        w.eval('qtRenderFilterPicker()');
        assert.ok(w.document.querySelector('[data-qt-filter-val="failed"]'), 'in the status filter');
    });

    test('TRF-8: the release todo is one row opening the RELEASE TODOS editor', (t) => {
        const { w, posted } = setup(t);
        w.qtTodos = [
            { id: 'rel', title: 'Release 1.1', status: 'group', group_kind: 'release', release: 'tom_uam@1.1.0', process_lines: ['release_cycle: plan › scope'], comprised_of: ['ph'], sourceFile: 'todos.q1.todo.yaml' },
            { id: 'ph', title: 'A phase', status: 'group', group_kind: 'release_phase', comprised_of: ['m'], sourceFile: 'todos.q1.todo.yaml' },
            { id: 'm', title: 'A member', status: 'not-started', sourceFile: 'todos.q1.todo.yaml' },
        ];
        w.eval('qtRenderList(); qtExpandAllGroups(); qtRenderList();');
        const rows = [...w.document.querySelectorAll('#qt-list-pane .qt-todo-item')].map((r: Win) => r.getAttribute('data-qt-id'));
        assert.ok(rows.includes('rel'));
        assert.ok(!rows.includes('ph'), 'a release phase todo is not listed');
        assert.equal(w.document.querySelectorAll('.qt-release-row').length, 1, 'one row, no group heading its members');
        const rel = w.document.querySelector('.qt-release-row');
        assert.match(rel.textContent, /Release 1\.1.*tom_uam@1\.1\.0.*release_cycle: plan › scope/);
        assert.ok(rel.querySelector('.qt-release-light.blue'));
        posted.length = 0;
        rel.click();
        assert.deepEqual(posted.map((m) => [m.type, m.questId, m.todoId]), [['qtOpenReleaseTodos', 'q1', 'rel']]);
        // Its fields of the release-todo and planning tools: read-only.
        w.qtRenderDetail({ id: 'c1', title: 'C', status: 'not-started', group_kind: 'candidates', release_phase: 'gate2', change_item: 'tom_uam@1.1.0#CHI-ITEM-3' });
        const ro = [...w.document.querySelectorAll('.qt-release-readonly')].map((i: Win) => [i.value, i.readOnly]);
        assert.deepEqual(ro, [['candidates', true], ['gate2', true], ['tom_uam@1.1.0#CHI-ITEM-3', true]]);
    });

    test('TRF-9: the host side', () => {
        // List rows carry the keys; a pointer's row is its record's, with its quest and state.
        const row = todoListItem({ id: 'rel', status: 'group', group_kind: 'release', release: 'p@1.0.0', product: 'p', phases: [['a']],
            processes: [{ process: 'release_cycle', position: 'plan/scope' }] }, 'todos.q1.todo.yaml');
        assert.deepEqual([row.group_kind, row.release, row.product, row.phases, row.process_lines], ['release', 'p@1.0.0', 'p', [['a']], ['release_cycle: plan › scope']]);
        assert.equal(processLine({ process: 'negotiation', owner: 'tom_core', status: 'sent' }), 'negotiation@tom_core: sent');
        const ptr: TodoListItem = { id: 'p1', ref: 'q2/p1', sourceFile: 'todos.q1.todo.yaml' };
        const [resolved, missing] = withResolvedPointers([ptr, { ...ptr, id: 'p2', ref: 'q2/p2' }], () => 'q1',
            (_q, id) => (id === 'p1' ? { record: { id: 'p1', title: 'Rec', status: 'in-progress' }, quest: 'q2', state: 'stale' } : {}));
        assert.deepEqual([resolved.title, resolved.status, resolved.ref, resolved.record_quest, resolved.ref_state], ['Rec', 'in-progress', 'q2/p1', 'q2', 'stale']);
        assert.equal(missing.ref_state, 'missing');
        // The handler: pointers through _resolvedPointerRecord, the body view, the choices, the save check, the command.
        const handler = src('handlers', 'questTodoPanel-handler.ts');
        assert.match(handler, /withResolvedPointers\(list, questOf, \(quest, id\) => _resolvedPointerRecord\(root, quest, id\)\)/);
        assert.match(handler, /const bodyView = payload \? todoBodyView\(payload\.body, payload\.body_type\) : undefined;/);
        assert.match(handler, /case 'qtGetReleaseChoices':[\s\S]*post\(\{ type: 'qtReleaseChoices', questId: qid, \.\.\._releaseChoices\(qid\) \}\)/);
        assert.match(handler, /releaseModelShapeError\(updates\) \?\? \(updates\.resources \? normaliseTodoResources\(updates\.resources\)\.error/);
        assert.match(handler, /export const SHOW_RELEASE_TODOS_COMMAND = 'tomAi\.showReleaseTodos';/);
        assert.match(handler, /if \(known\) \{ await vscode\.commands\.executeCommand\(SHOW_RELEASE_TODOS_COMMAND, args\); \}/);
        // A release todo's row carries its effective revisioning mode with its source (10_cex3).
        assert.match(handler, /const mode = row\.group_kind === 'release' \? _releaseModeOf\(q, String\(row\.id\)\) : undefined;/);
        assert.match(handler, /const m = liveUnitMode\(quest, \{ kind: 'group', id \}\);/);
    });
});
