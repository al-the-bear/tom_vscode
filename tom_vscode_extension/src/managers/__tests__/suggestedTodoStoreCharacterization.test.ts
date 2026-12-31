/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Characterization of managers/suggestedTodoStore.ts as it behaves today (idea agentkit_and_om,
 * DP-part-extension-migration-3): what it writes, where, and how it reads it back, so its replacement by the
 * TypeScript API's todos module has something to pass. suggestedTodoStore.test.ts covers filing, listing, dismissing
 * and adding at the level of the entries; these tests pin down the files themselves. The store has no update: a
 * suggestion is filed, then dismissed or added.
 *
 *   SGCH-1 location and record: `todos-suggested.<quest>.todo.yaml` beside the quest's own todo file; the record as
 *          given, `status` defaulting to `not-started` (a given status kept), `filed_by` with `at` taken from `now`
 *          (`YYYY-MM-DDTHH:MM`, UTC) unless the origin has one, the notes ending in `[suggestion] <reason>` (newlines
 *          folded) and `[suggestion-actions] <JSON>`; no reason and no actions: no store lines
 *   SGCH-2 read back: the store's lines taken out of `notes` (no `notes` left when they were all there was), the
 *          actions as given, `at` from `filed_by.at`
 *   SGCH-3 listing: newest first by `at` across quests; `all` reads the three files; a quest without a file lists
 *          nothing; an unreadable file is skipped; findSuggestedTodo looks in one state
 *   SGCH-4 dismissed: out of the open file (the others stay), into `todos-suggested-deleted.<quest>.todo.yaml` with
 *          `deleted: <today>` and `[dismissed <date of now>] <reason>` (newlines folded; without a reason the bare
 *          marker); an unknown id and a quest without suggestions are refused with the store's message
 *   SGCH-5 added: out of the open file, into `todos-suggested-archived.<quest>.todo.yaml` with `archived: <today>`
 *          and `[added as <id> <date of now>]`; an unknown id refused
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml } from 'yaml';

import { mkQuestFolder } from '../../tools/__tests__/_fixtures.js';
import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const A = 'sgca';
const B = 'sgcb';
const fixture = mkQuestFolder(A, { exchangesPerSubsystem: 0 });
mkQuestFolder(B, { root: fixture.root, exchangesPerSubsystem: 0 });
const WS = fs.realpathSync(fixture.root);
installVscodeStub({ workspaceFolders: [WS] });

import * as questTodo from '../questTodoManager.js';
import { dismissSuggestedTodo, fileSuggestedTodo, findSuggestedTodo, listSuggestedTodos, markSuggestionAdded, suggestionFilePath } from '../suggestedTodoStore.js';
import { localDateOf } from '../../utils/todoDates.js';
import type { EntryAction } from '../../utils/entryActions.js';

after(() => fixture.cleanup());

for (const q of [A, B]) {
    questTodo.createTodoFromJsonInFile(path.join(WS, '_ai', 'quests', q, `todos.${q}.todo.yaml`), { id: `${q}1`, title: `T ${q}1`, description: 'x', status: 'not-started' } as never);
}

const ORIGIN = { quest: B, run: 'r1', session: 'default@r1', todo: `${B}1` };
const NOW = new Date('2026-12-14T19:05:00Z');
const TODAY = localDateOf(new Date());
const record = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> =>
    ({ id, title: `Suggested ${id}`, description: `Do ${id}.`, priority: 'medium', ...extra });

/** The records of a suggestion file, by id. */
function recordsOf(file: string): Map<string, Record<string, unknown>> {
    const doc = parseYaml(fs.readFileSync(file, 'utf8')) as { todos?: Array<Record<string, unknown>> };
    return new Map((doc.todos ?? []).map((t) => [String(t.id), t]));
}

describe('suggested todo store: the files (characterization)', () => {
    test('SGCH-1 location and the record written', () => {
        const actions: EntryAction[] = [{ id: 'queue', label: 'Queue it', kind: 'queueTodo', todo: `${A}/${A}1` }];
        assert.equal(fileSuggestedTodo(A, record('c1', { notes: 'Seen while working.' }), ORIGIN, 'a gap\n  in the docs', NOW, actions).ok, true);
        assert.equal(fileSuggestedTodo(A, record('c2', { status: 'decision-needed' }), { ...ORIGIN, at: '2026-12-01T08:00' }, undefined, NOW).ok, true);

        const file = suggestionFilePath(A);
        assert.equal(file, path.join(WS, '_ai', 'quests', A, `todos-suggested.${A}.todo.yaml`));
        assert.equal(path.dirname(file), path.dirname(questTodo.persistentTodoPath(A)), 'beside the quest\'s own todo file');

        const written = recordsOf(file);
        const c1 = written.get('c1')!;
        assert.equal(c1.title, 'Suggested c1');
        assert.equal(c1.description, 'Do c1.');
        assert.equal(c1.priority, 'medium');
        assert.equal(c1.status, 'not-started', 'the default status');
        assert.deepEqual(c1.filed_by, { ...ORIGIN, at: '2026-12-14T19:05' }, '`at` from now, UTC, to the minute');
        assert.equal(c1.notes, `Seen while working.\n[suggestion] a gap in the docs\n[suggestion-actions] ${JSON.stringify(actions)}`);

        const c2 = written.get('c2')!;
        assert.equal(c2.status, 'decision-needed', 'a given status is kept');
        assert.deepEqual(c2.filed_by, { ...ORIGIN, at: '2026-12-01T08:00' }, 'the origin\'s own `at` is kept');
        assert.equal(c2.notes, undefined, 'no reason, no actions: no store lines');
    });

    test('SGCH-2 read back', () => {
        const c1 = findSuggestedTodo(A, 'c1')!;
        assert.equal(c1.todo.notes, 'Seen while working.');
        assert.equal(c1.reason, 'a gap in the docs');
        assert.deepEqual(c1.actions, [{ id: 'queue', label: 'Queue it', kind: 'queueTodo', todo: `${A}/${A}1` }]);
        assert.equal(c1.at, '2026-12-14T19:05');
        assert.equal(c1.file, `todos-suggested.${A}.todo.yaml`);
        assert.equal(c1.state, 'open');

        fileSuggestedTodo(A, record('c3'), ORIGIN, 'only a reason', NOW);
        const c3 = findSuggestedTodo(A, 'c3')!;
        assert.equal('notes' in c3.todo, false, 'notes holding only store lines read back as none');
        assert.equal(c3.reason, 'only a reason');
    });

    test('SGCH-3 listing', () => {
        fileSuggestedTodo(B, record('b1'), { ...ORIGIN, at: '2026-12-20T10:00' }, undefined, NOW);
        const all = listSuggestedTodos([A, B]);
        assert.deepEqual(all.map((e) => `${e.quest}/${String(e.todo.id)}`), [`${B}/b1`, `${A}/c1`, `${A}/c3`, `${A}/c2`], 'newest first by `at`, across quests');
        assert.deepEqual(listSuggestedTodos(['nosuggestions']), [], 'a quest without a file lists nothing');
        assert.equal(findSuggestedTodo(A, 'c1', 'dismissed'), undefined, 'one state only');

        // An unreadable file is skipped, the others still listed.
        const broken = suggestionFilePath(B, 'dismissed');
        fs.writeFileSync(broken, 'todos: [\n  - id: x\n    title: : :\n');
        assert.deepEqual(listSuggestedTodos([B], 'all').map((e) => String(e.todo.id)), ['b1']);
        fs.unlinkSync(broken);
    });

    test('SGCH-4 dismissed', () => {
        assert.deepEqual(dismissSuggestedTodo(A, 'c3', 'covered\nby sgca1', NOW), { ok: true });
        assert.deepEqual(dismissSuggestedTodo(A, 'c2', undefined, NOW), { ok: true });

        const open = recordsOf(suggestionFilePath(A));
        assert.deepEqual([...open.keys()], ['c1'], 'the others stay in the open file');

        const deletedFile = suggestionFilePath(A, 'dismissed');
        assert.equal(deletedFile, path.join(WS, '_ai', 'quests', A, `todos-suggested-deleted.${A}.todo.yaml`));
        const deleted = recordsOf(deletedFile);
        const date = localDateOf(NOW);
        assert.equal(deleted.get('c3')!.notes, `[suggestion] only a reason\n[dismissed ${date}] covered by sgca1`);
        assert.equal(deleted.get('c2')!.notes, `[dismissed ${date}]`, 'without a reason: the bare marker');
        assert.equal(String(deleted.get('c3')!.deleted), TODAY, 'stamped with the day it moved');
        assert.equal(deleted.get('c3')!.status, 'not-started', 'the status is kept');

        assert.deepEqual(dismissSuggestedTodo(A, 'nope', 'x', NOW), { ok: false, error: `Quest ${A} has no open suggestion nope.` });
        assert.deepEqual(dismissSuggestedTodo('nosuggestions', 'c1', 'x', NOW), { ok: false, error: 'Quest nosuggestions has no open suggestion c1.' });
    });

    test('SGCH-5 added', () => {
        assert.deepEqual(markSuggestionAdded(A, 'c1', `${A}2_alöu-added`, NOW), { ok: true });
        assert.equal(recordsOf(suggestionFilePath(A)).size, 0, 'the open file is left empty');

        const archivedFile = suggestionFilePath(A, 'added');
        assert.equal(archivedFile, path.join(WS, '_ai', 'quests', A, `todos-suggested-archived.${A}.todo.yaml`));
        const archived = recordsOf(archivedFile).get('c1')!;
        assert.match(String(archived.notes), new RegExp(`\\n\\[added as ${A}2_alöu-added ${localDateOf(NOW)}\\]$`));
        assert.equal(String(archived.archived), TODAY, 'stamped with the day it moved');
        assert.deepEqual(archived.filed_by, { ...ORIGIN, at: '2026-12-14T19:05' }, 'the origin travels with it');

        assert.deepEqual(markSuggestionAdded(A, 'c1', 'x', NOW), { ok: false, error: `Quest ${A} has no open suggestion c1.` });
    });
});
