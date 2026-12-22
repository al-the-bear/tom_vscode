/**
 * A todo's packages, `scope.projects` (collab_execution 01a_cex8; `scope.project` retired into it, 01a_cex8b): the todo tools check each name
 * against the listing of the workspace folder the quest is bound to and warn, never refuse (utils/todoScopeProjects.ts,
 * services/questProjects.ts).
 *
 *   TSP-1 the names of a scope (`scope.projects`, once each; a leftover `project` key is not read); an unknown name and an ambiguous one (with the
 *         candidates' paths) are each a sentence of the warning; known names none
 *   TSP-2 tomAi_createQuestTodo / tomAi_updateQuestTodo: the todo is written and the answer carries the warning; the
 *         retired `scope.project` is refused; an
 *         update without `scope` is not checked; no listing (or a failing one) is no warning
 *   TSP-3 the picker's choices: by name then path, a duplicate name marked
 *   TSP-4 the quest's listing root: its recorded workspace folder (relative to the Tom root), else the window's
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { createQuestTodoImpl, updateQuestTodoImpl, type QuestTodoFull, type QuestTodoToolsDeps } from '../quest-todo-tools.js';
import { checkScopeProjects, projectPickerChoices, scopeProjectNames, scopeProjectsWarning } from '../../utils/todoScopeProjects.js';
import { questListingRoot, questProjects } from '../../services/questProjects.js';
import type { WorkspaceProject } from '../../services/workspaceProjects.js';

const project = (rel: string, name = path.basename(rel), language = 'dart'): WorkspaceProject => ({
    id: name, name, path: rel, absolutePath: `/ws/${rel}`, language, type: 'dart_package', natures: [],
});
const LISTING = [project('tom_ai/core/tom_core'), project('app/utils', 'utils'), project('lib/utils', 'utils'), project('ext/tom_ext', 'tom_ext', 'typescript')];

function deps(listing: (() => Promise<{ root: string; projects: WorkspaceProject[] } | undefined>) | undefined): QuestTodoToolsDeps {
    const todos = new Map<string, QuestTodoFull>();
    return {
        store: {
            listFiles: () => ['todos.q.todo.yaml'],
            listTodos: () => [...todos.values()],
            findById: (_q, id) => todos.get(id),
            create: (_q, t) => { todos.set(t.id, { ...t } as QuestTodoFull); return todos.get(t.id)!; },
            update: (_q, id, u) => { const t = todos.get(id); if (!t) { return undefined; } Object.assign(t, u); return t; },
            move: () => undefined,
            delete: () => false,
        },
        ...(listing ? { questProjects: listing } : {}),
    };
}

describe('scope.projects: the package list', () => {
    test('TSP-1: unknown and ambiguous names', () => {
        assert.deepEqual(scopeProjectNames({ projects: ['utils', 'tom_core', ' ', 'nope', 'utils'] }), ['utils', 'tom_core', 'nope']);
        assert.deepEqual(scopeProjectNames({ project: 'tom_core' } as never), [], 'the retired key names nothing');
        assert.deepEqual(scopeProjectNames(undefined), []);
        const check = checkScopeProjects({ projects: ['tom_core', 'utils', 'nope'] }, LISTING);
        assert.deepEqual(check, { unknown: ['nope'], ambiguous: [{ name: 'utils', paths: ['app/utils', 'lib/utils'] }] });
        const warning = scopeProjectsWarning({ projects: ['missing', 'utils'] }, LISTING, '/ws') ?? '';
        assert.match(warning, /scope project "missing" is not in the project listing of \/ws/);
        assert.match(warning, /scope project "utils" names 2 projects of \/ws \(app\/utils, lib\/utils\)/);
        assert.equal(scopeProjectsWarning({ projects: ['tom_core', 'tom_ext'] }, LISTING, '/ws'), undefined);
    });

    test('TSP-2: the tools warn and write', async () => {
        const d = deps(async () => ({ root: '/ws', projects: LISTING }));
        const created = JSON.parse(await createQuestTodoImpl(d, { questId: 'q', todo: { id: 'a1', description: 'A', scope: { projects: ['tom_core', 'nope'] } } as never }));
        assert.equal(created.ok, true, 'never refused');
        assert.deepEqual(created.todo.scope, { projects: ['tom_core', 'nope'] });
        assert.match(created.warning, /"nope" is not in the project listing of \/ws/);
        const fine = JSON.parse(await createQuestTodoImpl(d, { questId: 'q', todo: { id: 'a2', description: 'B', scope: { projects: ['tom_ext'] } } as never }));
        assert.equal(fine.warning, undefined);
        const updated = JSON.parse(await updateQuestTodoImpl(d, { questId: 'q', todoId: 'a2', updates: { scope: { projects: ['utils'] } } }));
        assert.equal(updated.ok, true);
        assert.match(updated.warning, /"utils" names 2 projects/);
        // The retired key is refused, nothing written (01a_cex8b).
        const retired = JSON.parse(await createQuestTodoImpl(d, { questId: 'q', todo: { id: 'a3', description: 'C', scope: { project: 'tom_core' } } as never }));
        assert.deepEqual([retired.ok, /scope\.project` is retired/.test(retired.error)], [false, true]);
        const retiredUpdate = JSON.parse(await updateQuestTodoImpl(d, { questId: 'q', todoId: 'a2', updates: { scope: { project: 'utils' } as never } }));
        assert.deepEqual([retiredUpdate.ok, /retired/.test(retiredUpdate.error)], [false, true]);
        const noScope = JSON.parse(await updateQuestTodoImpl(d, { questId: 'q', todoId: 'a1', updates: { title: 'T' } }));
        assert.equal(noScope.warning, undefined, 'an update without scope is not checked');
        // No listing, or one that fails: written, no warning.
        for (const listing of [async () => undefined, async () => { throw new Error('buildkit down'); }]) {
            const dd = deps(listing);
            const r = JSON.parse(await createQuestTodoImpl(dd, { questId: 'q', todo: { id: 'b1', description: 'C', scope: { projects: ['nope'] } } as never }));
            assert.equal(r.ok, true);
            assert.equal(r.warning, undefined);
        }
    });

    test('TSP-3: the picker\'s choices', () => {
        assert.deepEqual(projectPickerChoices(LISTING).map((c) => [c.name, c.path, c.language, c.duplicate]), [
            ['tom_core', 'tom_ai/core/tom_core', 'dart', false],
            ['tom_ext', 'ext/tom_ext', 'typescript', false],
            ['utils', 'app/utils', 'dart', true],
            ['utils', 'lib/utils', 'dart', true],
        ]);
    });

    test('TSP-4: the quest\'s listing root', async () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quest-projects-'));
        try {
            const questsRoot = path.join(tmp, '_ai', 'quests');
            fs.mkdirSync(path.join(questsRoot, 'bound', 'config'), { recursive: true });
            fs.writeFileSync(path.join(questsRoot, 'bound', 'config', 'extension_config.bound.yaml'), 'workspaceFolder: inhouse/container\n');
            const ctx = { tomRoot: tmp, windowFolder: '/window', questsRoot };
            assert.equal(questListingRoot('bound', ctx), path.join(tmp, 'inhouse', 'container'));
            assert.equal(questListingRoot('free', ctx), '/window', 'no recorded folder: the window\'s');
            assert.equal(questListingRoot('free', { questsRoot }), undefined);
            const listed: string[] = [];
            const r = await questProjects('bound', ctx, async (root) => { listed.push(root); return { ok: true, source: 'buildkit', binary: 'b', root, projects: LISTING }; });
            assert.deepEqual(listed, [path.join(tmp, 'inhouse', 'container')]);
            assert.equal(r?.projects.length, 4);
            assert.equal(await questProjects('bound', ctx, async () => ({ ok: false, error: 'x' })), undefined);
        } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    });
});
