/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Suggested todos (sugtodos1): the store (managers/suggestedTodoStore.ts), the file kind
 * (utils/todoArchiveNames.ts) and the tools (tools/suggested-todo-tools.ts), over a scratch `_ai`.
 *
 *   SGS-1 filed: the record with `filed_by` and the reason in `todos-suggested.<quest>.todo.yaml`; listed open with its
 *         origin and reason (the store's own note lines kept out of `notes`); a second open suggestion with the same id
 *         is refused, an unknown quest too
 *   SGS-2 no todo of the quest: the file is in no todo list (listTodoFiles, readAllTodos, the ALL_TODO_FILES scope),
 *         findTodoById does not see it, its id is not reserved (a todo with that id can be created)
 *   SGS-3 dismissed: to `todos-suggested-deleted.<quest>.todo.yaml` with the reason; listed as dismissed; a second
 *         dismissal is refused
 *   SGS-4 added: to `todos-suggested-archived.<quest>.todo.yaml` with the id it was added as; listed as added
 *   SGS-5 the file kind: isSuggestedTodoFile, isLiveQuestTodoFile, matchesTodoFileScope's showSuggestedFiles, the
 *         suggestion siblings are neither archived nor deleted todo files of the quest
 *   SGS-6 the schema: the open, added and dismissed suggestion files are valid todo files (the workspace's
 *         `_ai/schemas/yaml/todo.schema.json`)
 *   SGT-1 tomAi_suggestTodo: refused — no quest, an unknown quest, no record, a record the create check refuses
 *         (no description, an id the quest has); filed — `suggested: true`, the user told once
 *   SGT-2 tomAi_listSuggestedTodos by quest and state; tomAi_dismissSuggestedTodo; an unknown state refused
 *   SGT-3 tomAi_createQuestTodo into another quest still files the todo there directly (decision 2 (b))
 *   SGT-4 the tools' timings
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const WS = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'suggested-todos-')));
installVscodeStub({ workspaceFolders: [WS] });

import * as questTodo from '../questTodoManager.js';
import { dismissSuggestedTodo, fileSuggestedTodo, listSuggestedTodos, markSuggestionAdded, suggestionFilePath } from '../suggestedTodoStore.js';
import { isArchivedTodoFile, isDeletedTodoFile, isLiveQuestTodoFile, isSuggestedTodoFile, matchesTodoFileScope, ALL_TODO_FILES } from '../../utils/todoArchiveNames.js';
import { dismissSuggestedTodoImpl, listSuggestedTodosImpl, suggestTodoImpl, type SuggestedTodoPorts } from '../../tools/suggested-todo-tools.js';
import { createQuestTodoProblem, createQuestTodoImpl } from '../../tools/quest-todo-tools.js';
import { liveQuestTodoDeps } from '../../tools/chat-enhancement-tools.js';
import { withTiming } from '../../tools/__tests__/_timing.js';
import Ajv from 'ajv';
import { parse as parseYaml } from 'yaml';

/** The workspace's todo schema (the `_ai` the extension's repository sits under). */
const REAL_SCHEMA = path.join(__dirname, '..', '..', '..', '..', '..', '..', '_ai', 'schemas', 'yaml', 'todo.schema.json');

const A = 'qa';
const B = 'qb';
for (const q of [A, B]) {
    questTodo.createTodoInFile(path.join(WS, '_ai', 'quests', q, `todos.${q}.todo.yaml`), { id: `${q}1`, title: `T ${q}1`, description: 'x', status: 'not-started' } as never);
}
const ORIGIN = { quest: B, run: 'r1', session: 'default@r1', todo: `${B}1`, at: '2026-12-14T20:00+01:00' };
const record = (id: string): Record<string, unknown> => ({ id, title: `Suggested ${id}`, description: `Do **${id}**.`, priority: 'medium', notes: 'Seen while working.' });

/** The live ports with the user's notices kept in `notices`. */
function ports(): SuggestedTodoPorts & { notices: string[] } {
    const notices: string[] = [];
    return {
        notices,
        quests: () => questTodo.listQuestIds(),
        recordProblem: (quest, todo) => createQuestTodoProblem(liveQuestTodoDeps, { questId: quest, todo } as never),
        filedBy: () => ({ ...ORIGIN }),
        file: (quest, todo, filedBy, reason) => fileSuggestedTodo(quest, todo, filedBy, reason),
        list: (quests, state) => listSuggestedTodos(quests, state),
        dismiss: (quest, id, reason) => dismissSuggestedTodo(quest, id, reason),
        told: (e) => { notices.push(`${e.quest}/${String(e.todo.id)}`); },
    };
}

describe('suggested todos', () => {
    test('SGS-1: filed and listed', () => {
        const r = fileSuggestedTodo(A, record('s1_alnv-one'), ORIGIN, 'found a gap\nin the docs');
        assert.equal(r.ok, true, JSON.stringify(r));
        const file = suggestionFilePath(A);
        assert.equal(path.basename(file), `todos-suggested.${A}.todo.yaml`);
        const raw = fs.readFileSync(file, 'utf8');
        assert.match(raw, /filed_by:\n\s+quest: qb/);
        assert.match(raw, /\[suggestion\] found a gap in the docs/);
        const [e] = listSuggestedTodos([A]);
        assert.equal(e.state, 'open');
        assert.equal(e.todo.id, 's1_alnv-one');
        assert.equal(e.todo.notes, 'Seen while working.', 'the store\'s own lines are kept out');
        assert.equal(e.reason, 'found a gap in the docs');
        assert.deepEqual(e.filedBy, ORIGIN);
        assert.equal(e.at, ORIGIN.at);
        assert.equal('filed_by' in e.todo, false, 'the origin is no field of the record');
        const twice = fileSuggestedTodo(A, record('s1_alnv-one'), ORIGIN);
        assert.equal(twice.ok, false);
        assert.match((twice as { error: string }).error, /already has an open suggestion s1_alnv-one/);
        assert.match((fileSuggestedTodo('nope', record('x'), ORIGIN) as { error: string }).error, /There is no quest nope/);
    });

    test('SGS-2: no todo of the quest', () => {
        assert.ok(!questTodo.listTodoFiles(A).some(isSuggestedTodoFile));
        assert.ok(!questTodo.listTodoFiles(A, ALL_TODO_FILES).some(isSuggestedTodoFile), 'ALL_TODO_FILES leaves them out');
        assert.ok(!questTodo.readAllTodos(A).some((t) => t.id === 's1_alnv-one'));
        assert.ok(!questTodo.readAllTodosShared(A, ALL_TODO_FILES).some((t) => t.id === 's1_alnv-one'));
        assert.equal(questTodo.findTodoById(A, 's1_alnv-one'), undefined);
        // No id reserved: the same id may be filed as a todo.
        assert.equal(createQuestTodoProblem(liveQuestTodoDeps, { questId: A, todo: record('s1_alnv-one') } as never), undefined);
    });

    test('SGS-3: dismissed', () => {
        fileSuggestedTodo(A, record('s2_alnv-two'), ORIGIN);
        assert.deepEqual(dismissSuggestedTodo(A, 's2_alnv-two', 'covered by qa1'), { ok: true });
        assert.ok(!listSuggestedTodos([A]).some((e) => e.todo.id === 's2_alnv-two'));
        const [d] = listSuggestedTodos([A], 'dismissed');
        assert.equal(d.todo.id, 's2_alnv-two');
        assert.equal(d.dismissedReason, 'covered by qa1');
        assert.equal(d.file, `todos-suggested-deleted.${A}.todo.yaml`);
        assert.match(fs.readFileSync(suggestionFilePath(A, 'dismissed'), 'utf8'), /deleted: /);
        assert.equal(dismissSuggestedTodo(A, 's2_alnv-two').ok, false);
    });

    test('SGS-4: added', () => {
        fileSuggestedTodo(A, record('s3_alnv-three'), ORIGIN);
        assert.deepEqual(markSuggestionAdded(A, 's3_alnv-three', 'qa2_alnv-three'), { ok: true });
        const [added] = listSuggestedTodos([A], 'added');
        assert.equal(added.addedAs, 'qa2_alnv-three');
        assert.equal(added.file, `todos-suggested-archived.${A}.todo.yaml`);
        assert.deepEqual(listSuggestedTodos([A], 'all').map((e) => e.state).sort(), ['added', 'dismissed', 'open']);
        assert.equal(markSuggestionAdded(A, 's3_alnv-three', 'x').ok, false);
    });

    test('SGS-5: the file kind', () => {
        for (const n of [`todos-suggested.${A}.todo.yaml`, `todos-suggested-archived.${A}.todo.yaml`, `todos-suggested-deleted.${A}.todo.yaml`]) {
            assert.equal(isSuggestedTodoFile(n), true, n);
            assert.equal(isLiveQuestTodoFile(n), false, n);
            assert.equal(isArchivedTodoFile(n), false, n);
            assert.equal(isDeletedTodoFile(n), false, n);
            assert.equal(matchesTodoFileScope(n, ALL_TODO_FILES), false, n);
            assert.equal(matchesTodoFileScope(n, { showSuggestedFiles: true }), true, n);
        }
        assert.equal(isLiveQuestTodoFile(`todos.${A}.todo.yaml`), true);
        assert.equal(isSuggestedTodoFile(`todos-archived.${A}.todo.yaml`), false);
        assert.equal(isArchivedTodoFile(`todos-archived.${A}.todo.yaml`), true);
    });

    test('SGS-6: the files are valid todo files', (t) => {
        if (!fs.existsSync(REAL_SCHEMA)) { t.skip(`no todo schema at ${REAL_SCHEMA}`); return; }
        const validate = new Ajv({ allErrors: true, strict: false }).compile(JSON.parse(fs.readFileSync(REAL_SCHEMA, 'utf8')));
        for (const state of ['open', 'added', 'dismissed'] as const) {
            const file = suggestionFilePath(A, state);
            assert.ok(fs.existsSync(file), file);
            const doc = parseYaml(fs.readFileSync(file, 'utf8'));
            assert.ok(validate(doc), `${path.basename(file)}: ${JSON.stringify(validate.errors)}`);
        }
    });

    test('SGT-1: tomAi_suggestTodo', () => {
        const p = ports();
        assert.equal(suggestTodoImpl(p, { quest: '', todo: record('z') }).code, 'noQuest');
        assert.equal(suggestTodoImpl(p, { quest: 'nope', todo: record('z') }).code, 'unknownQuest');
        assert.equal(suggestTodoImpl(p, { quest: A, todo: undefined as never }).code, 'incompleteRecord');
        const noDescription = suggestTodoImpl(p, { quest: A, todo: { id: 'z1_alnv-x', title: 'x' } });
        assert.equal(noDescription.code, 'incompleteRecord');
        assert.match(String(noDescription.error), /description/);
        const taken = suggestTodoImpl(p, { quest: A, todo: record(`${A}1`) });
        assert.equal(taken.code, 'incompleteRecord');
        assert.match(String(taken.error), /already exists in quest/);
        const ok = suggestTodoImpl(p, { quest: A, todo: record('s4_alnv-four'), reason: 'why not' });
        assert.equal(ok.ok, true, JSON.stringify(ok));
        assert.equal(ok.suggested, true);
        assert.equal(ok.file, `todos-suggested.${A}.todo.yaml`);
        assert.deepEqual(p.notices, [`${A}/s4_alnv-four`]);
        assert.equal(suggestTodoImpl(p, { quest: A, todo: record('s4_alnv-four') }).code, 'refused', 'an open suggestion with that id');
    });

    test('SGT-2: list and dismiss', () => {
        const p = ports();
        const listed = listSuggestedTodosImpl(p, { quest: A });
        assert.deepEqual((listed.suggestions as Array<{ id: string }>).map((s) => s.id).sort(), ['s1_alnv-one', 's4_alnv-four']);
        assert.equal((listSuggestedTodosImpl(p, { state: 'dismissed' }).suggestions as unknown[]).length, 1);
        assert.equal(listSuggestedTodosImpl(p, { state: 'later' as never }).code, 'invalidState');
        assert.equal(listSuggestedTodosImpl(p, { quest: 'nope' }).code, 'unknownQuest');
        assert.deepEqual(dismissSuggestedTodoImpl(p, { quest: A, id: 's4_alnv-four', reason: 'withdrawn' }), { ok: true, quest: A, id: 's4_alnv-four', state: 'dismissed' });
        assert.equal(dismissSuggestedTodoImpl(p, { quest: A, id: 's4_alnv-four' }).code, 'refused');
        assert.equal(dismissSuggestedTodoImpl(p, { quest: A, id: '' }).code, 'missing');
    });

    test('SGT-3: tomAi_createQuestTodo still files across quests', async () => {
        const r = JSON.parse(await createQuestTodoImpl({ ...liveQuestTodoDeps, onMutate: undefined }, { questId: B, todo: { id: 'qb2_alnv-direct', description: 'filed directly' } } as never));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(questTodo.findTodoById(B, 'qb2_alnv-direct')?._sourceFile, `todos.${B}.todo.yaml`);
        assert.ok(!listSuggestedTodos([B]).length);
    });

    test('SGT-4: timings', async () => {
        const p = ports();
        await withTiming('tomAi_suggestTodo:typical', async () => suggestTodoImpl(p, { quest: A, todo: record('s5_alnv-five') }));
        await withTiming('tomAi_listSuggestedTodos:typical', async () => listSuggestedTodosImpl(p, {}));
        await withTiming('tomAi_dismissSuggestedTodo:typical', async () => dismissSuggestedTodoImpl(p, { quest: A, id: 's5_alnv-five' }));
    });
});
