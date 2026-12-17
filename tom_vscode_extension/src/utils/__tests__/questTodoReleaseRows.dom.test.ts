/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Release todos in the todo panel (collab_execution 10_cex3; media/questTodoPanel/main.js, one script for @WS › Quest
 * TODO, @TOM › QUEST TODOS and @TOM TODO › TODO), in a JSDOM running the real script.
 *
 *   TRR-1 one quest: one row per release todo, at the top of the list whatever the grouping, with its release, process
 *         position, the progress of its release phase todos and, on the second line, the effective revisioning mode
 *         with its source; no release phase todo row; a click opens the RELEASE TODOS editor
 *   TRR-2 several quests: one row per release todo of each quest, at the top of the list (combined) and at the top of
 *         its quest's section (arranged by quest)
 *   TRR-3 the two links: Open in RELEASE EXPLORER, Open in RELEASE PLANNING (qtOpenRelease), not the editor
 *   TRR-4 the shared hide/unhide (Group todo members hidden): on, the groups and todos inside a release are hidden; off,
 *         they are listed in their groups; the release row stays either way
 *   TRR-5 *hide generated*: a generated wrapper is left out, the release row and the member it wraps shown once; with
 *         the filter off the wrapper is listed, still without duplicates; candidates and change-set rows are not shown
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

function setup(t: { after(fn: () => void): void }, quest = 'q1'): { w: Win; posted: Win[] } {
    const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    w.vscode = { postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined };
    w.eval('var qtViewConfig = {};\n' + media('shared', 'mdOverlay.js') + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
    w.eval(`qtCurrentQuestId = '${quest}';`);
    return { w, posted };
}

const member = (quest: string, id: string, status: string): Win => ({ ref: id, quest, id, title: id, status, found: true });

/** A quest's todos: its release todo (two phase todos, one completed), a group in phase 2 with a todo, a loose todo. */
function questTodos(q: string, file: string): Win[] {
    return [
        { id: 'aa1', title: 'A loose todo', status: 'not-started', sourceFile: file },
        {
            id: `rel${q}`, title: `Release of ${q}`, status: 'group', group_kind: 'release', release: `${q}app@1.5.0`, product: `${q}app`,
            process_lines: ['tom_specs: phase3 › review'], comprised_of: [`ph1${q}`, `ph2${q}`], release_mode: { mode: 'releasebranch-strict', source: 'release-todo', from: `rel${q}` },
            group_members: [member(q, `ph1${q}`, 'completed'), member(q, `ph2${q}`, 'in-progress')], sourceFile: file,
        },
        { id: `ph1${q}`, title: 'Phase 1', status: 'completed', group_kind: 'release_phase', comprised_of: [], part_of: [`rel${q}`], sourceFile: file },
        { id: `ph2${q}`, title: 'Phase 2', status: 'in-progress', group_kind: 'release_phase', comprised_of: ['gg1'], group_members: [member(q, 'gg1', 'group')], part_of: [`rel${q}`], sourceFile: file },
        { id: 'gg1', title: 'A group of the release', status: 'group', comprised_of: ['gg2'], group_members: [member(q, 'gg2', 'not-started')], part_of: [`ph2${q}`], sourceFile: file },
        { id: 'gg2', title: 'A todo of the release', status: 'not-started', part_of: ['gg1'], sourceFile: file },
    ];
}

const ids = (w: Win): string[] => [...w.document.querySelectorAll('#qt-list-pane .qt-todo-item')].map((r: Win) => r.getAttribute('data-qt-id'));
const render = (w: Win, todos: Win[], extra = ''): void => {
    w.eval(`qtTodos = ${JSON.stringify(todos)}; ${extra} qtRenderList(); qtExpandAllGroups(); qtRenderList();`);
};
const text = (el: Win): string => el.textContent.replace(/\s+/g, ' ').trim();

describe('release todos in the todo panel', () => {
    test('TRR-1: one quest', (t) => {
        const { w, posted } = setup(t);
        for (const grouped of [true, false]) {
            render(w, questTodos('q1', 'todos.q1.todo.yaml'), `qtGroupByPrefix = ${grouped};`);
            const rows = ids(w);
            assert.equal(rows[0], 'relq1', `the release row first (grouped ${grouped})`);
            assert.equal(rows.filter((r) => r === 'relq1').length, 1);
            assert.ok(!rows.includes('ph1q1') && !rows.includes('ph2q1'), 'no release phase todo row');
        }
        const row = w.document.querySelector('.qt-release-row');
        assert.deepEqual(['.ttitle', '.qt-release-chip', '.qt-release-process', '.qt-release-progress'].map((c) => text(row.querySelector(c))), ['Release of q1', 'q1app@1.5.0', 'tom_specs: phase3 › review', '1/2 phases']);
        assert.equal(text(row.querySelector('.qt-release-mode')), 'releasebranch-strict (release-todo relq1)');
        posted.length = 0;
        row.querySelector('.ttitle').click();
        assert.deepEqual(posted.map((m) => [m.type, m.questId, m.todoId]), [['qtOpenReleaseTodos', 'q1', 'relq1']]);
    });

    test('TRR-2: several quests', (t) => {
        const { w } = setup(t);
        w.qtHandleMessage({ type: 'qtScope', available: true, plain: false, quests: ['q1', 'q2'], prefix: true, scope: { kind: 'all', files: { live: true, archived: false, deleted: false }, order: 'combined' }, buttonText: 'All quests (2)' });
        const todos = [...questTodos('q1', 'q1/todos.q1.todo.yaml'), ...questTodos('q2', 'q2/todos.q2.todo.yaml')];
        render(w, todos);
        const rows = ids(w);
        assert.deepEqual(rows.slice(0, 2), ['q1/relq1', 'q2/relq2'], 'one row per release todo, at the top');
        assert.equal(w.document.querySelectorAll('.qt-release-row').length, 2);
        assert.ok(!rows.some((r) => /\/ph\d/.test(r)), 'no release phase todo rows');
        w.qtHandleMessage({ type: 'qtScope', available: true, plain: false, quests: ['q1', 'q2'], prefix: true, scope: { kind: 'all', files: { live: true, archived: false, deleted: false }, order: 'quest-groups' }, buttonText: 'All quests (2)' });
        render(w, todos);
        const byQuest = ids(w);
        const q2At = byQuest.indexOf('q2/relq2');
        assert.equal(byQuest[0], 'q1/relq1', 'the top of q1\'s section');
        assert.ok(byQuest.slice(1, q2At).every((r) => r.startsWith('q1/')) && q2At > 1, 'the top of q2\'s section, after q1\'s rows');
    });

    test('TRR-3: the two links', (t) => {
        const { w, posted } = setup(t);
        render(w, questTodos('q1', 'todos.q1.todo.yaml'));
        posted.length = 0;
        w.document.querySelector('[data-qt-release-open="explorer"]').click();
        w.document.querySelector('[data-qt-release-open="planning"] .codicon').click();
        assert.deepEqual(posted, [
            { type: 'qtOpenRelease', target: 'explorer', questId: 'q1', todoId: 'relq1', release: 'q1app@1.5.0', product: 'q1app' },
            { type: 'qtOpenRelease', target: 'planning', questId: 'q1', todoId: 'relq1', release: 'q1app@1.5.0', product: 'q1app' },
        ], 'the links, not the RELEASE TODOS editor');
    });

    test('TRR-4: the shared hide/unhide', (t) => {
        const { w } = setup(t);
        render(w, questTodos('q1', 'todos.q1.todo.yaml'), 'qtHideGroupMembers = false;');
        const shown = ids(w);
        assert.ok(shown.includes('gg1') && shown.includes('gg2'), 'unhidden: the release\'s group and todo are listed');
        render(w, questTodos('q1', 'todos.q1.todo.yaml'), 'qtHideGroupMembers = true;');
        assert.deepEqual(ids(w), ['relq1', 'aa1'], 'hidden: only the release row and the loose todo');
    });

    test('TRR-5: hide generated; candidates and change sets', (t) => {
        const { w } = setup(t);
        const todos = [
            ...questTodos('q1', 'todos.q1.todo.yaml').map((x: Win) => (x.id === 'aa1' ? { ...x, part_of: ['wrap1'] } : x)),
            { id: 'wrap1', title: 'Wrapper of aa1', status: 'group', generated: true, comprised_of: ['aa1'], group_members: [member('q1', 'aa1', 'not-started')], sourceFile: 'todos.q1.todo.yaml' },
            { id: 'cand', title: 'Candidates', status: 'group', group_kind: 'candidates', candidate_hidden: true, sourceFile: 'todos.q1.todo.yaml' },
            { id: 'cs1', title: 'Change set', status: 'group', group_kind: 'change_set', candidate_hidden: true, sourceFile: 'todos.q1.todo.yaml' },
            { id: 'cf1', title: 'From the candidates file', status: 'not-started', candidate_hidden: true, sourceFile: 'candidates.q1.todo.yaml' },
        ];
        const count = (rows: string[], id: string): number => rows.filter((r) => r === id).length;
        render(w, todos, 'qtHideGenerated = true; qtHideGroupMembers = true; qtGroupByPrefix = false;');
        let rows = ids(w);
        assert.ok(!rows.includes('wrap1'), 'the wrapper hidden');
        assert.deepEqual([count(rows, 'relq1'), count(rows, 'aa1')], [1, 1], 'no duplicates');
        for (const id of ['cand', 'cs1', 'cf1']) { assert.ok(!rows.includes(id), `${id} not shown`); }
        render(w, todos, 'qtHideGenerated = false; qtHideGroupMembers = true; qtGroupByPrefix = false;');
        rows = ids(w);
        assert.deepEqual([count(rows, 'wrap1'), count(rows, 'relq1'), count(rows, 'aa1')], [1, 1, 1], 'the wrapper listed with the filter off; each row once');
    });
});
