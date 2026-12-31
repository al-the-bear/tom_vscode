/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) and todo ids as keys */
/**
 * Tool-impl tests for `quest-todo-tools.ts` — the six
 * `tomAi_*QuestTodo*` tools.
 *
 * Strategy: in-memory `QuestTodoStoreAccess` fake — Map-of-Maps
 * (`quest → file → Map<id, QuestTodoFull>`) that mirrors the
 * production behaviour:
 *   - `create` defaults `status: 'not-started'`
 *   - `update` preserves fields not present in the updates object
 *     (the "update preserving unknown fields" guarantee)
 *   - `delete` honours the optional `sourceFile` hint
 *   - `move` rewrites the source + target file atomically
 *
 * Coverage entry #16 four-row checklist:
 *
 *   a) Description clarity — verified in the impl file; YAML
 *      schema, auto-id-rules-don't-exist, priority/status enums
 *      all documented.
 *   b) Ambiguities — covered:
 *        - "moveQuestTodo across quests": rejected at the impl
 *          when targetFile contains slashes
 *        - update-preserves-unknown-fields: dedicated test
 *        - list filters (status, tags any-match, file scoping)
 *        - missing id on get/update/move/delete: structured JSON
 *        - id collision on create: rejected with pointer to
 *          `tomAi_updateQuestTodo`
 *   c) Tests via in-memory store fake. Round-trip create → list →
 *      get → update → move → delete with assertions at every step.
 *   d) Timing — all six typical cases via `withTiming`.
 */

import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

import { withTiming } from './_timing.js';
import {
    archiveQuestTodosImpl,
    createQuestTodoImpl,
    deleteQuestTodoImpl,
    deleteQuestTodosImpl,
    getQuestTodoImpl,
    listQuestTodosImpl,
    moveQuestTodoImpl,
    updateQuestTodoImpl,
    type QuestTodoArchiveAccess,
    type QuestTodoArchiveToolsDeps,
    type QuestTodoFull,
    type QuestTodoStoreAccess,
    type QuestTodoSummary,
    type QuestTodoToolsDeps,
    type TodoFileMoveSummary,
    CREATE_QUEST_TODO_DESCRIPTION,
    CREATE_QUEST_TODO_TOOL,
    LIST_QUEST_TODOS_TOOL,
    UPDATE_QUEST_TODO_DESCRIPTION,
    UPDATE_QUEST_TODO_TOOL,
} from '../quest-todo-tools.js';

// ---------------------------------------------------------------------------
// In-memory store fake
// ---------------------------------------------------------------------------

interface FakeStore extends QuestTodoStoreAccess {
    inspect(): Map<string, Map<string, Map<string, QuestTodoFull>>>;
}

function makeStore(): FakeStore {
    // quest → file → Map<id, QuestTodoFull>
    const byQuest = new Map<string, Map<string, Map<string, QuestTodoFull>>>();

    function quest(qId: string): Map<string, Map<string, QuestTodoFull>> {
        if (!byQuest.has(qId)) { byQuest.set(qId, new Map()); }
        return byQuest.get(qId)!;
    }

    function findFileFor(qId: string, todoId: string): string | undefined {
        for (const [fileName, items] of quest(qId).entries()) {
            if (items.has(todoId)) { return fileName; }
        }
        return undefined;
    }

    return {
        inspect() { return byQuest; },
        listFiles(qId) { return Array.from(quest(qId).keys()).sort(); },
        listTodos(qId, file) {
            const out: QuestTodoSummary[] = [];
            for (const [fileName, items] of quest(qId).entries()) {
                if (file && file !== fileName) { continue; }
                for (const t of items.values()) {
                    out.push({
                        id: t.id, title: t.title, description: t.description,
                        status: t.status, priority: t.priority, tags: t.tags,
                        sourceFile: fileName,
                    });
                }
            }
            return out;
        },
        findById(qId, todoId) {
            const fileName = findFileFor(qId, todoId);
            if (!fileName) { return undefined; }
            const t = quest(qId).get(fileName)!.get(todoId)!;
            return { ...t, sourceFile: fileName };
        },
        create(qId, todo, file) {
            const fileName = file ?? `todos.${qId}.todo.yaml`;
            if (!quest(qId).has(fileName)) { quest(qId).set(fileName, new Map()); }
            const item: QuestTodoFull = {
                ...todo,
                status: todo.status ?? 'not-started',
                created: new Date().toISOString().slice(0, 10),
                sourceFile: fileName,
            };
            quest(qId).get(fileName)!.set(todo.id, item);
            return { ...item };
        },
        update(qId, todoId, updates) {
            const fileName = findFileFor(qId, todoId);
            if (!fileName) { return undefined; }
            const existing = quest(qId).get(fileName)!.get(todoId)!;
            // CRITICAL: only set fields that are present in `updates` — the
            // unknown-field-preservation guarantee. This is what the test
            // pins.
            const next: QuestTodoFull = { ...existing };
            for (const [k, v] of Object.entries(updates)) {
                if (v !== undefined) {
                    (next as unknown as Record<string, unknown>)[k] = v;
                }
            }
            next.updated = new Date().toISOString().slice(0, 10);
            quest(qId).get(fileName)!.set(todoId, next);
            return { ...next };
        },
        move(qId, todoId, targetFile) {
            const fromFile = findFileFor(qId, todoId);
            if (!fromFile) { return undefined; }
            const item = quest(qId).get(fromFile)!.get(todoId)!;
            quest(qId).get(fromFile)!.delete(todoId);
            if (!quest(qId).has(targetFile)) { quest(qId).set(targetFile, new Map()); }
            const moved = { ...item, sourceFile: targetFile };
            quest(qId).get(targetFile)!.set(todoId, moved);
            return { ...moved };
        },
        delete(qId, todoId, _sourceFile) {
            const fileName = findFileFor(qId, todoId);
            if (!fileName) { return false; }
            quest(qId).get(fileName)!.delete(todoId);
            return true;
        },
    };
}

interface SpiedDeps extends QuestTodoToolsDeps {
    spy: { mutateCalls: number };
}

function makeDeps(): SpiedDeps {
    const spy = { mutateCalls: 0 };
    return {
        store: makeStore(),
        spy,
        onMutate: () => { spy.mutateCalls++; },
    };
}

let deps: SpiedDeps;
beforeEach(() => { deps = makeDeps(); });

// Convenience: seed the store with a couple of items.
async function seedTwo(): Promise<void> {
    await createQuestTodoImpl(deps, {
        questId: 'q1',
        todo: { id: 'first-thing', description: 'do first', priority: 'high', tags: ['blocker'] },
    });
    await createQuestTodoImpl(deps, {
        questId: 'q1',
        file: 'todos.other.todo.yaml',
        todo: { id: 'second-thing', description: 'do second', tags: ['frontend'] },
    });
    deps.spy.mutateCalls = 0;
}

// ===========================================================================
// listQuestTodos
// ===========================================================================

describe('listQuestTodosImpl', () => {

    test('typical call: aggregates across files, returns summary shape', async () => {
        await seedTwo();
        const raw = await withTiming('tomAi_listQuestTodos:typical', () =>
            listQuestTodosImpl(deps, { questId: 'q1' }));
        const r = JSON.parse(raw);
        assert.equal(r.ok, true);
        assert.equal(r.count, 2);
        const summary: QuestTodoSummary = r.items[0];
        // Summary shape — full fields like `scope`, `notes`, `created` must NOT be in the response
        for (const fullOnly of ['scope', 'references', 'dependencies', 'blocked_by', 'notes', 'created', 'updated', 'completed_date', 'completed_by']) {
            assert.ok(!(fullOnly in summary), `${fullOnly} must not appear in summary`);
        }
    });

    test('file: "all" is the same as omitting file (aggregate across)', async () => {
        await seedTwo();
        const a = JSON.parse(await listQuestTodosImpl(deps, { questId: 'q1' }));
        const b = JSON.parse(await listQuestTodosImpl(deps, { questId: 'q1', file: 'all' }));
        assert.equal(a.count, b.count);
    });

    test('file scoping: passing a specific filename narrows the result', async () => {
        await seedTwo();
        const r = JSON.parse(await listQuestTodosImpl(deps, {
            questId: 'q1', file: 'todos.q1.todo.yaml',
        }));
        assert.equal(r.count, 1);
        assert.equal(r.items[0].id, 'first-thing');
    });

    test('status + tags filters combine (status AND tags-any-match)', async () => {
        await seedTwo();
        await createQuestTodoImpl(deps, {
            questId: 'q1',
            todo: { id: 'third', description: '...', status: 'completed', tags: ['blocker'] },
        });
        const r = JSON.parse(await listQuestTodosImpl(deps, {
            questId: 'q1', status: 'completed', tags: ['blocker'],
        }));
        assert.equal(r.count, 1);
        assert.equal(r.items[0].id, 'third');
    });

    test('missing questId returns instructive error', async () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const r = JSON.parse(await listQuestTodosImpl(deps, {} as any));
        assert.match(r.error, /`questId` is required/);
    });
});

// ===========================================================================
// getQuestTodo
// ===========================================================================

describe('getQuestTodoImpl', () => {

    test('typical call: returns the full record including sourceFile', async () => {
        await seedTwo();
        const raw = await withTiming('tomAi_getQuestTodo:typical', () =>
            getQuestTodoImpl(deps, { questId: 'q1', todoId: 'first-thing' }));
        const r = JSON.parse(raw);
        assert.equal(r.ok, true);
        assert.equal(r.todo.id, 'first-thing');
        assert.equal(r.todo.priority, 'high');
        assert.equal(r.todo.sourceFile, 'todos.q1.todo.yaml');
    });

    test('MISSING id: structured JSON error pointing at listQuestTodos', async () => {
        const r = JSON.parse(await getQuestTodoImpl(deps, { questId: 'q1', todoId: 'nope' }));
        assert.equal(r.ok, false);
        assert.match(r.error, /not found.*tomAi_listQuestTodos/);
    });

    test('missing questId or todoId returns explicit error', async () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const r = JSON.parse(await getQuestTodoImpl(deps, { questId: 'q1' } as any));
        assert.match(r.error, /`questId` and `todoId` are both required/);
    });
});

// ===========================================================================
// createQuestTodo
// ===========================================================================

describe('createQuestTodoImpl', () => {

    test('typical call: creates the todo, fires onMutate, defaults status', async () => {
        const raw = await withTiming('tomAi_createQuestTodo:typical', () =>
            createQuestTodoImpl(deps, {
                questId: 'q1',
                todo: { id: 'new-feature', description: 'add it' },
            }));
        const r = JSON.parse(raw);
        assert.equal(r.ok, true);
        assert.equal(r.todo.id, 'new-feature');
        assert.equal(r.todo.status, 'not-started', 'status defaults to not-started');
        assert.equal(deps.spy.mutateCalls, 1);
    });

    /**
     * SCD203 — a reused id STEM is reported, and nothing else is.
     *
     * The exact-id check above is the only collision the tool ever had, and
     * `scc5_aict-x` genuinely differs from `scc5_agñd-y`, so a batch that
     * restarts its numbering is accepted in full. The file stays valid; what
     * breaks is the `<prefix>*` iteration the user dispatches work from, which
     * then sends two unrelated todos for one request.
     *
     * MEASURED before choosing the shape, over the 4 992 ids in this
     * workspace: 3 100 carry a parseable `<stem><number>_<datecode>` and 1 892
     * do not, and eleven live stems are shared across quests today — one of
     * them by 22 todos, plainly deliberately. That is why this warns instead
     * of rejecting, and why an unparseable id is passed through in silence.
     */
    test('SCD203 F-1: a reused stem under a different date code warns and '
        + 'still creates [2026-09-15]', async () => {
        await createQuestTodoImpl(deps, {
            questId: 'q1', todo: { id: 'scc5_agnd-first-one', description: 'a' },
        });
        const r = JSON.parse(await createQuestTodoImpl(deps, {
            questId: 'q1', todo: { id: 'scc5_aict-second-one', description: 'b' },
        }));
        assert.equal(r.ok, true, 'the todo is still created — the ids differ');
        assert.equal(r.todo.id, 'scc5_aict-second-one');
        assert.match(r.warning, /stem "scc5" is already in use by 1 todo/);
        assert.match(r.warning, /scc5_agnd-first-one/);
        assert.match(r.warning, /`scc5\*` iteration now matches 2 todos/);
    });

    test('SCD203 F-2: a genuinely new stem warns about nothing [2026-09-15]', async () => {
        await createQuestTodoImpl(deps, {
            questId: 'q1', todo: { id: 'scc5_agnd-first-one', description: 'a' },
        });
        const r = JSON.parse(await createQuestTodoImpl(deps, {
            questId: 'q1', todo: { id: 'scc6_aict-different-number', description: 'b' },
        }));
        assert.equal(r.ok, true);
        assert.equal(r.warning, undefined, 'a different number is a different stem');
    });

    test('SCD203 F-3: an id with no date code is unaffected [2026-09-15]', async () => {
        // Nearly two thousand ids in this workspace look like this. Warning on
        // them would mean inventing a stem from an id that has none.
        await createQuestTodoImpl(deps, {
            questId: 'q1', todo: { id: 'add-validation', description: 'a' },
        });
        const r = JSON.parse(await createQuestTodoImpl(deps, {
            questId: 'q1', todo: { id: 'add-validation-again', description: 'b' },
        }));
        assert.equal(r.ok, true);
        assert.equal(r.warning, undefined);
    });

    test('SCD203 F-4: the separator after the date code may be `_`, not only '
        + '`-` [2026-09-15]', async () => {
        // The obvious reading — require a hyphen — covers 1 352 of the 3 100
        // date-coded ids. The `tcopen172_ahkl_tom_core_server_…` family uses an
        // underscore and is exactly the long-running numbered batch this is
        // for, so excluding it would have missed the case by construction.
        await createQuestTodoImpl(deps, {
            questId: 'q1', todo: { id: 'tcopen9_ahkl_tom_core-first', description: 'a' },
        });
        const r = JSON.parse(await createQuestTodoImpl(deps, {
            questId: 'q1', todo: { id: 'tcopen9_aict_tom_core-second', description: 'b' },
        }));
        assert.equal(r.ok, true);
        assert.match(r.warning, /stem "tcopen9"/);
    });

    test('SCD203 F-5: a five-letter run after the stem is not a date code '
        + '[2026-09-15]', async () => {
        // The guard against reading a stem out of an id that merely starts the
        // same way. `x1_abcde-…` has no four-letter code — it has a five-letter
        // word — and treating it as one would pair unrelated todos.
        await createQuestTodoImpl(deps, {
            questId: 'q1', todo: { id: 'x1_abcde-word-not-a-code', description: 'a' },
        });
        const r = JSON.parse(await createQuestTodoImpl(deps, {
            questId: 'q1', todo: { id: 'x1_aict-real-code', description: 'b' },
        }));
        assert.equal(r.ok, true);
        assert.equal(r.warning, undefined, 'the first id has no parseable stem');
    });

    test('SCD203 F-6: the warning counts every sharer and lists at most five '
        + '[2026-09-15]', async () => {
        // One live stem in this workspace is shared by 22 todos. A warning
        // that prints all of them is a warning nobody reads to the end, and
        // the point being made is that the stem is shared — not which
        // twenty-two share it.
        for (const code of ['agna', 'agnb', 'agnc', 'agnd', 'agne', 'agnf', 'agng']) {
            await createQuestTodoImpl(deps, {
                questId: 'q1', todo: { id: `many4_${code}-x`, description: 'a' },
            });
        }
        const r = JSON.parse(await createQuestTodoImpl(deps, {
            questId: 'q1', todo: { id: 'many4_aict-late', description: 'b' },
        }));
        assert.match(r.warning, /already in use by 7 todos/);
        assert.match(r.warning, /\(\+2 more\)/);
        // Five ids, and only five: the stem itself is named as `"many4"`
        // without the trailing underscore, so this counts listed ids alone.
        assert.equal((r.warning.match(/many4_/g) ?? []).length, 5);
    });

    test('SCD203 F-7: a stem shared in ANOTHER quest is not reported '
        + '[2026-09-15]', async () => {
        // `<prefix>*` iteration runs within one quest, so a stem reused in a
        // different quest is not a collision for this purpose — and reporting
        // it would make the warning fire constantly across a workspace whose
        // quests number their batches independently.
        await createQuestTodoImpl(deps, {
            questId: 'q2', todo: { id: 'scc7_agnd-elsewhere', description: 'a' },
        });
        const r = JSON.parse(await createQuestTodoImpl(deps, {
            questId: 'q1', todo: { id: 'scc7_aict-here', description: 'b' },
        }));
        assert.equal(r.ok, true);
        assert.equal(r.warning, undefined);
    });

    test('SCD203 F-8: the first todo of a stem does not warn about ITSELF '
        + '[2026-09-15]', async () => {
        // This pins the ORDERING, which is what makes the collision scan
        // correct: it runs before the create, so the proposed id is not in the
        // list it is compared against. There is no self-exclusion filter to
        // fall back on — move the create above the scan and this goes red with
        // "already in use by 1 todo: itself".
        const r = JSON.parse(await createQuestTodoImpl(deps, {
            questId: 'q1', todo: { id: 'brandnew3_aict-only-one', description: 'a' },
        }));
        assert.equal(r.ok, true);
        assert.equal(r.warning, undefined);
    });

    test('AUTO-ID MYTH: missing todo.id explicitly rejected with corrective message', async () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const r = JSON.parse(await createQuestTodoImpl(deps, {
            questId: 'q1',
            todo: { description: 'add it' } as any,
        }));
        assert.equal(r.ok, false);
        assert.match(r.error, /`todo\.id` is required/);
        assert.match(r.error, /NO auto-id rules/);
    });

    test('ID COLLISION: re-creating the same id rejected, points at updateQuestTodo', async () => {
        await createQuestTodoImpl(deps, {
            questId: 'q1',
            todo: { id: 'dup', description: 'one' },
        });
        const r = JSON.parse(await createQuestTodoImpl(deps, {
            questId: 'q1',
            todo: { id: 'dup', description: 'two' },
        }));
        assert.equal(r.ok, false);
        assert.match(r.error, /already exists/);
        assert.match(r.error, /tomAi_updateQuestTodo/);
    });

    test('targets specific file when `file` is provided', async () => {
        await createQuestTodoImpl(deps, {
            questId: 'q1',
            file: 'todos.frontend.todo.yaml',
            todo: { id: 'item-a', description: '...' },
        });
        const files = deps.store.listFiles('q1');
        assert.ok(files.includes('todos.frontend.todo.yaml'));
    });

    test('missing questId or description rejected', async () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const r1 = JSON.parse(await createQuestTodoImpl(deps, { todo: { id: 'x', description: 'y' } } as any));
        assert.match(r1.error, /`questId` is required/);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const r2 = JSON.parse(await createQuestTodoImpl(deps, { questId: 'q1', todo: { id: 'x' } } as any));
        assert.match(r2.error, /`todo\.description` is required/);
    });

    test('a todo can be created waiting on decisions', async () => {
        // The whole point of the status: the model records what it does not
        // know instead of guessing, and the todo cannot be picked up until the
        // user has answered.
        const r = JSON.parse(await createQuestTodoImpl(deps, {
            questId: 'q1',
            todo: {
                id: 'needs-input',
                description: 'migrate the store',
                status: 'decision-needed',
                decisions: [
                    { summary: 'Which database?', decision_needed: 'Postgres or MySQL' },
                ],
            },
        }));
        assert.equal(r.ok, true);
        assert.equal(r.todo.status, 'decision-needed');
        assert.deepEqual(r.todo.decisions, [
            { summary: 'Which database?', decision_needed: 'Postgres or MySQL' },
        ]);
    });
});

// ===========================================================================
// updateQuestTodo
// ===========================================================================

describe('updateQuestTodoImpl', () => {

    test('RELEASE_PHASES: a release todo\'s phases and members are the release-todo tools\' (08_cex7)', async () => {
        deps.store.create('q1', { id: 'rel-x', title: 'Release', status: 'group', group_kind: 'release', release: 'tom_x@1.0.0', product: 'tom_x', comprised_of: [] } as never);
        const phases = JSON.parse(await updateQuestTodoImpl(deps, { questId: 'q1', todoId: 'rel-x', updates: { phases: [['a']] } as never }));
        assert.equal(phases.ok, false);
        assert.match(phases.error, /A release todo's phases — its release phase todos — are written by the release-todo tools \(tomAi_createReleaseTodo \/ tomAi_updateReleaseTodo\)/);
        const members = JSON.parse(await updateQuestTodoImpl(deps, { questId: 'q1', todoId: 'rel-x', updates: { comprised_of: ['a'] } as never }));
        assert.match(members.error, /comprised_of/);
        const title = JSON.parse(await updateQuestTodoImpl(deps, { questId: 'q1', todoId: 'rel-x', updates: { title: 'Release 1.0.0' } }));
        assert.equal(title.ok, true, 'its other fields stay the general tools\'');
    });

    test('GROUP_OPEN: a group set completed with members open is written, with a warning naming them (groupopen1)', async () => {
        deps.store.create('q1', { id: 'grp-x', title: 'Group', status: 'group', comprised_of: ['m-done', 'm-open', 'q2/m-far', 'm-gone'] } as never);
        deps.store.create('q1', { id: 'm-done', title: 'Done', status: 'completed' } as never);
        deps.store.create('q1', { id: 'm-open', title: 'Open', status: 'in-progress' } as never);
        deps.store.create('q2', { id: 'm-far', title: 'Far', status: 'cancelled' } as never);
        const r = JSON.parse(await updateQuestTodoImpl(deps, { questId: 'q1', todoId: 'grp-x', updates: { status: 'completed' } }));
        assert.equal(r.ok, true, 'written: completing by hand is allowed');
        assert.equal(r.todo.status, 'completed');
        assert.match(r.warning, /grp-x was set completed while 2 members are not done: m-open \(in-progress\), m-gone \(not found\)/);
        deps.store.create('q1', { id: 'grp-y', title: 'Group', status: 'group', comprised_of: ['m-done'] } as never);
        const clean = JSON.parse(await updateQuestTodoImpl(deps, { questId: 'q1', todoId: 'grp-y', updates: { status: 'completed' } }));
        assert.equal(clean.warning, undefined, 'every member done: no warning');
        deps.store.create('q1', { id: 'grp-z', title: 'Group', status: 'group', comprised_of: ['m-open'] } as never);
        const cancelled = JSON.parse(await updateQuestTodoImpl(deps, { questId: 'q1', todoId: 'grp-z', updates: { status: 'cancelled', notes: 'dropped: superseded' } }));
        assert.deepEqual([cancelled.ok, cancelled.warning], [true, undefined], 'cancelling a group stays allowed, no warning');
    });

    test('LAST_ANSWER: an agent cannot set last_answer (the queue writes it)', async () => {
        await seedTwo();
        const update = JSON.parse(await updateQuestTodoImpl(deps, {
            questId: 'q1', todoId: 'first-thing',
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
            updates: { last_answer: 'made up' } as never,
        }));
        assert.equal(update.ok, false);
        assert.match(update.error, /`last_answer` is written by the prompt queue/);
        assert.equal(deps.spy.mutateCalls, 0, 'nothing written');
        const create = JSON.parse(await createQuestTodoImpl(deps, {
            questId: 'q1',
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
            todo: { id: 'with-answer', description: 'x', last_answer: 'made up' } as never,
        }));
        assert.equal(create.ok, false);
        assert.match(create.error, /`last_answer` is written by the prompt queue/);
    });

    test('typical call: status flip, fires onMutate', async () => {
        await seedTwo();
        const raw = await withTiming('tomAi_updateQuestTodo:typical', () =>
            updateQuestTodoImpl(deps, {
                questId: 'q1', todoId: 'first-thing',
                updates: { status: 'in-progress' },
            }));
        const r = JSON.parse(raw);
        assert.equal(r.ok, true);
        assert.equal(r.todo.status, 'in-progress');
        assert.equal(deps.spy.mutateCalls, 1);
    });

    test('UPDATE PRESERVES UNKNOWN FIELDS: scope, references, notes survive an update of unrelated fields', async () => {
        // Seed a todo with rich fields including ones the update schema doesn't list
        await createQuestTodoImpl(deps, {
            questId: 'q1',
            todo: {
                id: 'rich',
                description: 'rich item',
                scope: { projects: ['tom_vscode_extension'], files: ['src/foo.ts'] },
                references: [{ type: 'doc', path: 'README.md' }],
                notes: 'long note here',
            },
        });
        // Update only the status; scope/references/notes must all survive
        await updateQuestTodoImpl(deps, {
            questId: 'q1', todoId: 'rich',
            updates: { status: 'completed', completed_date: '2026-05-30' },
        });
        const r = JSON.parse(await getQuestTodoImpl(deps, { questId: 'q1', todoId: 'rich' }));
        assert.equal(r.todo.status, 'completed');
        assert.equal(r.todo.completed_date, '2026-05-30');
        // CRITICAL: the unknown-to-update-schema fields are intact
        assert.deepEqual(r.todo.scope, { projects: ['tom_vscode_extension'], files: ['src/foo.ts'] });
        assert.deepEqual(r.todo.references, [{ type: 'doc', path: 'README.md' }]);
        assert.equal(r.todo.notes, 'long note here');
    });

    test('MISSING id: structured JSON error pointing at listQuestTodos', async () => {
        const r = JSON.parse(await updateQuestTodoImpl(deps, {
            questId: 'q1', todoId: 'nope', updates: { status: 'completed' },
        }));
        assert.equal(r.ok, false);
        assert.match(r.error, /not found.*tomAi_listQuestTodos/);
    });

    test('recording the answers releases the todo', async () => {
        // The round-trip that closes a decision: the user answers, the model
        // writes the answer back and moves the todo out of decision-needed.
        await createQuestTodoImpl(deps, {
            questId: 'q1',
            todo: {
                id: 'waiting',
                description: 'migrate the store',
                status: 'decision-needed',
                decisions: [{ summary: 'Which database?', decision_needed: 'Postgres or MySQL' }],
            },
        });
        await updateQuestTodoImpl(deps, {
            questId: 'q1', todoId: 'waiting',
            updates: {
                status: 'not-started',
                decisions: [{ summary: 'Which database?', decision_needed: 'Postgres or MySQL', decision: 'Postgres' }],
            },
        });
        const r = JSON.parse(await getQuestTodoImpl(deps, { questId: 'q1', todoId: 'waiting' }));
        assert.equal(r.todo.status, 'not-started');
        assert.equal(r.todo.decisions[0].decision, 'Postgres');
    });

    test('an update that says nothing about decisions leaves them alone', async () => {
        await createQuestTodoImpl(deps, {
            questId: 'q1',
            todo: {
                id: 'keeps-them',
                description: 'x',
                status: 'decision-needed',
                decisions: [{ summary: 'Which database?' }],
            },
        });
        await updateQuestTodoImpl(deps, {
            questId: 'q1', todoId: 'keeps-them', updates: { title: 'renamed' },
        });
        const r = JSON.parse(await getQuestTodoImpl(deps, { questId: 'q1', todoId: 'keeps-them' }));
        assert.deepEqual(r.todo.decisions, [{ summary: 'Which database?' }]);
    });
});

// ===========================================================================
// The model-facing contract for decisions
// ===========================================================================

describe('decision-needed is offered to the model', () => {

    const statusEnums: Array<[string, unknown]> = [
        ['list', (LIST_QUEST_TODOS_TOOL.inputSchema.properties as any).status],
        ['create', ((CREATE_QUEST_TODO_TOOL.inputSchema.properties as any).todo.properties).status],
        ['update', ((UPDATE_QUEST_TODO_TOOL.inputSchema.properties as any).updates.properties).status],
    ];

    for (const [name, prop] of statusEnums) {
        test(`the ${name} tool's status enum offers decision-needed`, () => {
            assert.ok((prop as { enum: string[] }).enum.includes('decision-needed'),
                'a status the model cannot name is a status it cannot set');
        });
    }

    test('create and update both expose the decisions list', () => {
        for (const props of [
            ((CREATE_QUEST_TODO_TOOL.inputSchema.properties as any).todo.properties),
            ((UPDATE_QUEST_TODO_TOOL.inputSchema.properties as any).updates.properties),
        ]) {
            const decisions = props.decisions;
            assert.equal(decisions?.type, 'array');
            const fields = Object.keys(decisions.items.properties);
            assert.deepEqual(fields.sort(), ['actions', 'decision', 'decision_needed', 'summary'], 'a decision may carry its Q&A actions (qaactions1)');
            assert.deepEqual(decisions.items.required, ['summary'],
                'a decision without a summary cannot be identified in the collapsed list');
        }
    });

    test('the descriptions tell the model when to use the status', () => {
        for (const description of [CREATE_QUEST_TODO_DESCRIPTION, UPDATE_QUEST_TODO_DESCRIPTION]) {
            assert.match(description, /decision-needed/);
            assert.match(description, /decisions/);
        }
    });
});

// ===========================================================================
// moveQuestTodo — within-quest only
// ===========================================================================

describe('moveQuestTodoImpl', () => {

    test('typical call: moves between files in the same quest', async () => {
        await seedTwo();
        const raw = await withTiming('tomAi_moveQuestTodo:typical', () =>
            moveQuestTodoImpl(deps, {
                questId: 'q1', todoId: 'first-thing',
                targetFile: 'todos.other.todo.yaml',
            }));
        const r = JSON.parse(raw);
        assert.equal(r.ok, true);
        assert.equal(r.todo.sourceFile, 'todos.other.todo.yaml');
        // Source file no longer has the item
        const orig = JSON.parse(await listQuestTodosImpl(deps, {
            questId: 'q1', file: 'todos.q1.todo.yaml',
        }));
        assert.ok(orig.items.every((i: QuestTodoSummary) => i.id !== 'first-thing'));
    });

    test('CROSS-QUEST MOVE REJECTED: targetFile with slash is explicit error', async () => {
        await seedTwo();
        const r1 = JSON.parse(await moveQuestTodoImpl(deps, {
            questId: 'q1', todoId: 'first-thing',
            targetFile: 'q2/todos.q2.todo.yaml',
        }));
        assert.equal(r1.ok, false);
        assert.match(r1.error, /Cross-quest moves are NOT supported/);
        // Same for backslash
        const r2 = JSON.parse(await moveQuestTodoImpl(deps, {
            questId: 'q1', todoId: 'first-thing',
            targetFile: 'q2\\todos.q2.todo.yaml',
        }));
        assert.match(r2.error, /Cross-quest moves are NOT supported/);
        // The todo must still be in its original location
        const after = JSON.parse(await getQuestTodoImpl(deps, {
            questId: 'q1', todoId: 'first-thing',
        }));
        assert.equal(after.todo.sourceFile, 'todos.q1.todo.yaml');
    });

    test('MISSING id: structured JSON error', async () => {
        const r = JSON.parse(await moveQuestTodoImpl(deps, {
            questId: 'q1', todoId: 'nope', targetFile: 'somewhere.todo.yaml',
        }));
        assert.equal(r.ok, false);
        assert.match(r.error, /not found.*tomAi_listQuestTodos/);
    });

    test('missing any required field rejected', async () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const r = JSON.parse(await moveQuestTodoImpl(deps, { questId: 'q1', todoId: 'x' } as any));
        assert.match(r.error, /`questId`, `todoId`, and `targetFile` are all required/);
    });
});

// ===========================================================================
// deleteQuestTodo
// ===========================================================================

describe('deleteQuestTodoImpl', () => {

    test('typical call: deletes, fires onMutate, returns {ok, deletedId, questId}', async () => {
        await seedTwo();
        const raw = await withTiming('tomAi_deleteQuestTodo:typical', () =>
            deleteQuestTodoImpl(deps, { questId: 'q1', todoId: 'first-thing' }));
        const r = JSON.parse(raw);
        assert.equal(r.ok, true);
        assert.equal(r.deletedId, 'first-thing');
        assert.equal(r.questId, 'q1');
        assert.equal(deps.spy.mutateCalls, 1);
    });

    test('MISSING id: structured JSON error', async () => {
        const r = JSON.parse(await deleteQuestTodoImpl(deps, { questId: 'q1', todoId: 'nope' }));
        assert.equal(r.ok, false);
        assert.match(r.error, /not found.*tomAi_listQuestTodos/);
    });

    test('sourceFile hint is accepted (impl forwards it to the store)', async () => {
        await seedTwo();
        const r = JSON.parse(await deleteQuestTodoImpl(deps, {
            questId: 'q1', todoId: 'second-thing',
            sourceFile: 'todos.other.todo.yaml',
        }));
        assert.equal(r.ok, true);
    });
});

// ===========================================================================
// archiveQuestTodos / deleteQuestTodos — TRA05 move-to-sibling tools
// ===========================================================================

/**
 * In-memory fake over the TRA01 move layer. Simulates a quest todo file
 * as `Map<id, status>`; moves eligible ids into a target list, skips
 * the rest with the production reason strings. Terminal-file refusal is
 * simulated for filenames whose first dot-segment ends `-archived` /
 * `-deleted`.
 */
interface ArchiveFake extends QuestTodoArchiveAccess {
    /** questId → file → Map<id, status> */
    files: Map<string, Map<string, Map<string, string>>>;
    seed(questId: string, file: string, items: Record<string, string>): void;
    target(questId: string, file: string): string[];
}

function makeArchiveFake(): ArchiveFake {
    const files = new Map<string, Map<string, Map<string, string>>>();
    const targets = new Map<string, string[]>();

    function fileMap(questId: string, file: string): Map<string, string> {
        if (!files.has(questId)) { files.set(questId, new Map()); }
        const q = files.get(questId)!;
        if (!q.has(file)) { q.set(file, new Map()); }
        return q.get(file)!;
    }

    function isTerminal(file: string): boolean {
        const firstSegment = file.split('.')[0];
        return firstSegment.endsWith('-archived') || firstSegment.endsWith('-deleted');
    }

    function siblingName(file: string, suffix: string): string {
        const parts = file.split('.');
        parts[0] = `${parts[0]}${suffix}`;
        return parts.join('.');
    }

    function move(
        questId: string, file: string, ids: string[],
        mode: 'archive' | 'delete',
    ): TodoFileMoveSummary {
        if (isTerminal(file)) {
            return { moved: [], skipped: [], targetFile: '', error: 'Source file is already an archived/deleted todo file' };
        }
        const src = files.get(questId)?.get(file);
        if (!src) {
            return { moved: [], skipped: [], targetFile: '', error: `Source todo file not found: ${questId}/${file}` };
        }
        const targetFile = siblingName(file, mode === 'archive' ? '-archived' : '-deleted');
        const key = `${questId}/${targetFile}`;
        if (!targets.has(key)) { targets.set(key, []); }
        const moved: string[] = [];
        const skipped: Array<{ id: string; reason: string }> = [];
        for (const id of ids) {
            const status = src.get(id);
            if (status === undefined) {
                skipped.push({ id, reason: 'Todo not found in source file' });
            } else if (mode === 'archive' && status !== 'completed') {
                skipped.push({ id, reason: 'Only completed todos can be archived' });
            } else if (mode === 'delete' && status === 'completed') {
                skipped.push({ id, reason: 'Completed todos can only be archived, not deleted' });
            } else {
                src.delete(id);
                targets.get(key)!.push(id);
                moved.push(id);
            }
        }
        return { moved, skipped, targetFile };
    }

    return {
        files,
        seed(questId, file, items) {
            const m = fileMap(questId, file);
            for (const [id, status] of Object.entries(items)) { m.set(id, status); }
        },
        target(questId, file) { return targets.get(`${questId}/${file}`) ?? []; },
        archiveTodos: (questId, file, todoIds) => move(questId, file, todoIds, 'archive'),
        deleteTodos: (questId, file, todoIds) => move(questId, file, todoIds, 'delete'),
        archiveAllCompleted(questId, file) {
            if (isTerminal(file)) {
                return { moved: [], skipped: [], targetFile: '', error: 'Source file is already an archived/deleted todo file' };
            }
            const src = files.get(questId)?.get(file);
            if (!src) {
                return { moved: [], skipped: [], targetFile: '', error: `Source todo file not found: ${questId}/${file}` };
            }
            const ids = [...src.entries()].filter(([, s]) => s === 'completed').map(([id]) => id);
            return move(questId, file, ids, 'archive');
        },
        deleteAllCancelled(questId, file) {
            if (isTerminal(file)) {
                return { moved: [], skipped: [], targetFile: '', error: 'Source file is already an archived/deleted todo file' };
            }
            const src = files.get(questId)?.get(file);
            if (!src) {
                return { moved: [], skipped: [], targetFile: '', error: `Source todo file not found: ${questId}/${file}` };
            }
            const ids = [...src.entries()].filter(([, s]) => s === 'cancelled').map(([id]) => id);
            return move(questId, file, ids, 'delete');
        },
    };
}

interface SpiedArchiveDeps extends QuestTodoArchiveToolsDeps {
    archive: ArchiveFake;
    spy: { mutateCalls: number };
}

function makeArchiveDeps(): SpiedArchiveDeps {
    const spy = { mutateCalls: 0 };
    const archive = makeArchiveFake();
    return { archive, spy, onMutate: () => { spy.mutateCalls++; } };
}

describe('archiveQuestTodosImpl', () => {

    test('typical call: moves completed ids to -archived sibling, skips others, fires onMutate', async () => {
        const aDeps = makeArchiveDeps();
        aDeps.archive.seed('q1', 'todos.q1.todo.yaml', {
            'done-1': 'completed', 'done-2': 'completed', 'open-1': 'in-progress',
        });
        const raw = await withTiming('tomAi_archiveQuestTodos:typical', () =>
            archiveQuestTodosImpl(aDeps, {
                questId: 'q1', todoIds: ['done-1', 'done-2', 'open-1'],
            }));
        const r = JSON.parse(raw);
        assert.equal(r.ok, true);
        assert.equal(r.file, 'todos.q1.todo.yaml', 'file defaults to todos.<questId>.todo.yaml');
        assert.equal(r.targetFile, 'todos-archived.q1.todo.yaml');
        assert.deepEqual(r.moved, ['done-1', 'done-2']);
        assert.equal(r.movedCount, 2);
        assert.equal(r.skipped.length, 1);
        assert.match(r.skipped[0].reason, /Only completed todos can be archived/);
        assert.deepEqual(aDeps.archive.target('q1', 'todos-archived.q1.todo.yaml'), ['done-1', 'done-2']);
        assert.equal(aDeps.spy.mutateCalls, 1);
    });

    test('allCompleted: true archives every completed todo in the file', async () => {
        const aDeps = makeArchiveDeps();
        aDeps.archive.seed('q1', 'todos.q1.todo.yaml', {
            a: 'completed', b: 'not-started', c: 'completed',
        });
        const r = JSON.parse(await archiveQuestTodosImpl(aDeps, {
            questId: 'q1', allCompleted: true,
        }));
        assert.equal(r.ok, true);
        assert.deepEqual(r.moved.sort(), ['a', 'c']);
    });

    test('validation: missing questId; both todoIds+allCompleted; neither; slashed file', async () => {
        const aDeps = makeArchiveDeps();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const r1 = JSON.parse(await archiveQuestTodosImpl(aDeps, {} as any));
        assert.match(r1.error, /`questId` is required/);
        const r2 = JSON.parse(await archiveQuestTodosImpl(aDeps, {
            questId: 'q1', todoIds: ['x'], allCompleted: true,
        }));
        assert.match(r2.error, /not both/);
        const r3 = JSON.parse(await archiveQuestTodosImpl(aDeps, { questId: 'q1' }));
        assert.match(r3.error, /Nothing to do/);
        const r4 = JSON.parse(await archiveQuestTodosImpl(aDeps, {
            questId: 'q1', file: 'sub/todos.q1.todo.yaml', todoIds: ['x'],
        }));
        assert.match(r4.error, /bare .*filename/);
        assert.equal(aDeps.spy.mutateCalls, 0, 'no mutate on validation failure');
    });

    test('TERMINAL SOURCE refused: -archived file passes error through, no onMutate', async () => {
        const aDeps = makeArchiveDeps();
        const r = JSON.parse(await archiveQuestTodosImpl(aDeps, {
            questId: 'q1', file: 'todos-archived.q1.todo.yaml', todoIds: ['x'],
        }));
        assert.equal(r.ok, false);
        assert.match(r.error, /already an archived\/deleted todo file/);
        assert.equal(aDeps.spy.mutateCalls, 0);
    });

    test('nothing moved (all skipped): ok but onMutate NOT fired', async () => {
        const aDeps = makeArchiveDeps();
        aDeps.archive.seed('q1', 'todos.q1.todo.yaml', { open: 'in-progress' });
        const r = JSON.parse(await archiveQuestTodosImpl(aDeps, {
            questId: 'q1', todoIds: ['open'],
        }));
        assert.equal(r.ok, true);
        assert.equal(r.movedCount, 0);
        assert.equal(aDeps.spy.mutateCalls, 0);
    });
});

describe('deleteQuestTodosImpl', () => {

    test('typical call: moves non-completed ids to -deleted sibling, skips completed, fires onMutate', async () => {
        const aDeps = makeArchiveDeps();
        aDeps.archive.seed('q1', 'todos.q1.todo.yaml', {
            'stale-1': 'cancelled', 'open-1': 'not-started', 'done-1': 'completed',
        });
        const raw = await withTiming('tomAi_deleteQuestTodos:typical', () =>
            deleteQuestTodosImpl(aDeps, {
                questId: 'q1', todoIds: ['stale-1', 'open-1', 'done-1'],
            }));
        const r = JSON.parse(raw);
        assert.equal(r.ok, true);
        assert.equal(r.targetFile, 'todos-deleted.q1.todo.yaml');
        assert.deepEqual(r.moved, ['stale-1', 'open-1']);
        assert.equal(r.skipped.length, 1);
        assert.match(r.skipped[0].reason, /can only be archived, not deleted/);
        assert.equal(aDeps.spy.mutateCalls, 1);
    });

    test('allCancelled: true moves only cancelled todos', async () => {
        const aDeps = makeArchiveDeps();
        aDeps.archive.seed('q1', 'todos.q1.todo.yaml', {
            a: 'cancelled', b: 'not-started', c: 'cancelled', d: 'completed',
        });
        const r = JSON.parse(await deleteQuestTodosImpl(aDeps, {
            questId: 'q1', allCancelled: true,
        }));
        assert.equal(r.ok, true);
        assert.deepEqual(r.moved.sort(), ['a', 'c']);
    });

    test('validation: both todoIds+allCancelled rejected; explicit file honoured', async () => {
        const aDeps = makeArchiveDeps();
        const r1 = JSON.parse(await deleteQuestTodosImpl(aDeps, {
            questId: 'q1', todoIds: ['x'], allCancelled: true,
        }));
        assert.match(r1.error, /not both/);
        aDeps.archive.seed('q1', 'other.q1.todo.yaml', { x: 'cancelled' });
        const r2 = JSON.parse(await deleteQuestTodosImpl(aDeps, {
            questId: 'q1', file: 'other.q1.todo.yaml', todoIds: ['x'],
        }));
        assert.equal(r2.ok, true);
        assert.equal(r2.targetFile, 'other-deleted.q1.todo.yaml');
    });

    test('MISSING SOURCE FILE: error passthrough as {ok:false}', async () => {
        const aDeps = makeArchiveDeps();
        const r = JSON.parse(await deleteQuestTodosImpl(aDeps, {
            questId: 'q1', todoIds: ['x'],
        }));
        assert.equal(r.ok, false);
        assert.match(r.error, /Source todo file not found/);
    });
});

// ===========================================================================
// Round-trip — create → list → get → update → move → delete
// ===========================================================================

describe('quest-todo — full round-trip', () => {

    test('create → list → get → update → move → delete walks the lifecycle', async () => {
        // 1. create
        const created = JSON.parse(await createQuestTodoImpl(deps, {
            questId: 'q1',
            todo: {
                id: 'lifecycle-todo',
                description: 'walk the lifecycle',
                priority: 'high',
                tags: ['test'],
                scope: { projects: ['tom_vscode_extension'] },
            },
        }));
        assert.equal(created.ok, true);

        // 2. list — should see it
        const listed = JSON.parse(await listQuestTodosImpl(deps, { questId: 'q1' }));
        assert.equal(listed.count, 1);
        assert.equal(listed.items[0].id, 'lifecycle-todo');

        // 3. get — full record including scope
        const full = JSON.parse(await getQuestTodoImpl(deps, { questId: 'q1', todoId: 'lifecycle-todo' }));
        assert.deepEqual(full.todo.scope, { projects: ['tom_vscode_extension'] });

        // 4. update — flip status; scope must survive
        await updateQuestTodoImpl(deps, {
            questId: 'q1', todoId: 'lifecycle-todo',
            updates: { status: 'in-progress' },
        });
        const afterUpdate = JSON.parse(await getQuestTodoImpl(deps, { questId: 'q1', todoId: 'lifecycle-todo' }));
        assert.equal(afterUpdate.todo.status, 'in-progress');
        assert.deepEqual(afterUpdate.todo.scope, { projects: ['tom_vscode_extension'] });

        // 5. move — to a different file
        await moveQuestTodoImpl(deps, {
            questId: 'q1', todoId: 'lifecycle-todo',
            targetFile: 'todos.frontend.todo.yaml',
        });
        const afterMove = JSON.parse(await getQuestTodoImpl(deps, { questId: 'q1', todoId: 'lifecycle-todo' }));
        assert.equal(afterMove.todo.sourceFile, 'todos.frontend.todo.yaml');
        // Scope still survives the move
        assert.deepEqual(afterMove.todo.scope, { projects: ['tom_vscode_extension'] });

        // 6. delete
        await deleteQuestTodoImpl(deps, { questId: 'q1', todoId: 'lifecycle-todo' });
        const finalList = JSON.parse(await listQuestTodosImpl(deps, { questId: 'q1' }));
        assert.equal(finalList.count, 0);

        // Lifecycle hook fired once per mutation (create + update + move + delete = 4)
        assert.equal(deps.spy.mutateCalls, 4);
    });
});

/**
 * SCE243 — the tool accepts one `references` shape, and says which.
 *
 * The schema (`todo.schema.json`, `$defs/reference`) defines a reference as
 * an object: `path` / `url` / `description` (at least one), optional `type`
 * and `lines`, all strings, nothing else. The tool used to coerce a bare
 * string to `{path}`, which guesses: a string may as well be a URL or a note.
 * Decided 2026-10-05: reject anything but the object form at the boundary,
 * with a message naming the object shape. (Strings already on disk stay
 * readable; that is pinned in questTodoCreateFields.test.ts.)
 */
describe('SCE243: references at the tool boundary', () => {
    const create = async (references: unknown) => JSON.parse(await createQuestTodoImpl(deps, {
        questId: 'q1',
        todo: { id: 'ref-todo', description: 'd', references } as never,
    }));

    test('R-1: a bare string is rejected, the error names the object form, and nothing is written', async () => {
        const r = await create(['doc/a.md']);
        assert.equal(r.ok, false);
        assert.match(r.error, /references\[0\] is a string/);
        assert.match(r.error, /\{"path": "doc\/a\.md"\}/);
        assert.equal(deps.store.findById('q1', 'ref-todo'), undefined);
        assert.equal(deps.spy.mutateCalls, 0);
    });

    test('R-2: the object form is accepted', async () => {
        const refs = [{ type: 'file', path: 'doc/a.md', description: 'why' }, { url: 'https://example.org' }];
        const r = await create(refs);
        assert.equal(r.ok, true);
        assert.deepEqual(deps.store.findById('q1', 'ref-todo')?.references, refs);
    });

    test('R-3: every other schema violation is named too', async () => {
        const cases: Array<[unknown, RegExp]> = [
            ['doc/a.md', /`references` must be a list/],
            [[{ file: 'doc/a.md' }], /references\[0\] has an unknown key "file"/],
            [[{ type: 'file' }], /references\[0\] needs at least one of path, url, description/],
            [[{ path: 42 }], /references\[0\]\.path must be a string/],
            [[null], /references\[0\] is null/],
            [[['doc/a.md']], /references\[0\] is a list/],
        ];
        for (const [refs, message] of cases) {
            const r = await create(refs);
            assert.equal(r.ok, false, `accepted ${JSON.stringify(refs)}`);
            assert.match(r.error, message);
        }
        assert.equal(deps.store.findById('q1', 'ref-todo'), undefined);
    });

    test('R-4: an update with a string reference is rejected and changes nothing', async () => {
        await createQuestTodoImpl(deps, { questId: 'q1', todo: { id: 'upd', description: 'd' } });
        const before = deps.spy.mutateCalls;
        const r = JSON.parse(await updateQuestTodoImpl(deps, {
            questId: 'q1', todoId: 'upd', updates: { references: ['x.md'], notes: 'n' } as never,
        }));
        assert.equal(r.ok, false);
        assert.match(r.error, /references\[0\] is a string/);
        const todo = deps.store.findById('q1', 'upd');
        assert.equal(todo?.notes, undefined, 'a rejected update must not apply its other fields either');
        assert.equal(deps.spy.mutateCalls, before);
    });

    test('R-5: absent or empty references stay allowed', async () => {
        assert.equal((await create(undefined)).ok, true);
        assert.equal(JSON.parse(await updateQuestTodoImpl(deps, {
            questId: 'q1', todoId: 'ref-todo', updates: { references: [] },
        })).ok, true);
    });

    test('R-6: the create description states the rule instead of promising coercion', () => {
        assert.doesNotMatch(CREATE_QUEST_TODO_DESCRIPTION, /may be a bare string/);
        assert.match(CREATE_QUEST_TODO_DESCRIPTION, /bare string is rejected/);
        assert.match(UPDATE_QUEST_TODO_DESCRIPTION, /bare string is rejected/);
    });
});

/**
 * SCE248 — an update that throws most of a text field away says so.
 *
 * Every field `tomAi_updateQuestTodo` is given REPLACES the stored value; that
 * is the implemented and intended semantics. The description used to state it
 * only for `decisions`, which implied the others merged, and a status-only
 * update replaced a todo's whole operating instructions in `notes` without a
 * word. Decided 2026-10-05: state the semantics for every field, and WARN
 * (never refuse; a deliberate rewrite is legitimate) when a `notes` or
 * `description` replacement loses more than half of the previous text.
 */
describe('SCE248: replacement warnings for notes and description', () => {
    const LONG = 'Step 1: run the corpus. Step 2: compare against the baseline. '
        + 'WHAT A FAILURE WOULD LOOK LIKE: a silent null where a value should be; '
        + 'do not widen the backstop; mirror any handler across both trees.';

    async function seed(fields: Record<string, string>) {
        await createQuestTodoImpl(deps, {
            questId: 'q1', todo: { id: 'n1', description: 'short description', ...fields } as never,
        });
    }
    const update = async (updates: Record<string, unknown>) =>
        JSON.parse(await updateQuestTodoImpl(deps, { questId: 'q1', todoId: 'n1', updates: updates as never }));

    test('N-1: notes shrunk by more than half: applied, with a warning naming what was replaced', async () => {
        await seed({ notes: LONG });
        const r = await update({ notes: 'status: green' });
        assert.equal(r.ok, true, 'a warning, never a refusal');
        assert.equal(deps.store.findById('q1', 'n1')?.notes, 'status: green', 'the update is applied');
        assert.match(r.warning, /`notes` was replaced, not appended/);
        assert.match(r.warning, new RegExp(`${LONG.length} → 13 characters`));
        assert.match(r.warning, /Step 1: run the corpus/, 'the start of the overwritten text is shown');
        assert.match(r.warning, /tomAi_getQuestTodo/);
    });

    test('N-2: description shrunk by more than half warns the same way', async () => {
        await createQuestTodoImpl(deps, { questId: 'q1', todo: { id: 'n1', description: LONG } });
        const r = await update({ description: 'Rewritten.' });
        assert.equal(r.ok, true);
        assert.match(r.warning, /`description` was replaced/);
    });

    test('N-3: clearing notes warns', async () => {
        await seed({ notes: LONG });
        const r = await update({ notes: '' });
        assert.equal(r.ok, true);
        assert.match(r.warning, /`notes` was replaced, not appended/);
        assert.match(r.warning, / → 0 characters/);
    });

    test('N-4: both fields shrunk: one warning naming both', async () => {
        await createQuestTodoImpl(deps, { questId: 'q1', todo: { id: 'n1', description: LONG, notes: LONG } as never });
        const r = await update({ notes: 'x', description: 'y' });
        assert.match(r.warning, /`notes`/);
        assert.match(r.warning, /`description`/);
    });

    test('N-5: no warning for an append, a small edit, an empty predecessor, or other fields', async () => {
        await seed({ notes: LONG });
        for (const updates of [
            { notes: `${LONG}\n\n2026-10-05: status green.` },        // the old text kept, plus more
            { notes: LONG.slice(0, Math.ceil(LONG.length / 2) + 1) },  // loses less than half
            { status: 'in-progress' },                                  // notes not touched
        ]) {
            await update({ notes: LONG }); // each case starts from the same text
            const r = await update(updates);
            assert.equal(r.ok, true);
            assert.equal(r.warning, undefined, `unexpected warning for ${JSON.stringify(updates).slice(0, 60)}`);
        }
        await createQuestTodoImpl(deps, { questId: 'q1', todo: { id: 'n2', description: 'd' } });
        const r = JSON.parse(await updateQuestTodoImpl(deps, { questId: 'q1', todoId: 'n2', updates: { notes: 'first notes' } }));
        assert.equal(r.warning, undefined, 'nothing was there to lose');
    });

    test('N-6: the description states the replacement semantics for every field', () => {
        for (const phrase of [
            /REPLACES the stored value/,
            /`notes` and `description` are overwritten, never appended to/,
            /`tags`, `dependencies`, `blocked_by`, `blocked_until`, `references` and `decisions` replace the whole list/,
            /`scope` replaces the whole object/,
            /empty string or empty list removes the field/,
            /`warning`/,
        ]) {
            assert.match(UPDATE_QUEST_TODO_DESCRIPTION, phrase);
        }
    });
});
