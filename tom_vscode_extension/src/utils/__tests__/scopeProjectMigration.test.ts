/**
 * The `_ai` format migration's step of format version 16: `scope.project` retired into `scope.projects` (01a_cex8b;
 * src/utils/scopeProjectMigration.ts, wired into src/utils/aiFormatMigration.ts).
 *
 *   SPM-1 a todo's `scope.project` is added to `scope.projects` — first when the list lacks it, the list made when there
 *         is none (in the place of `project`; in the list's own style, block or flow), nothing added when it holds it —
 *         and the key removed; an empty one just removed; the file's own top-level scope too; as splices into the
 *         text: everything else byte for byte (comments, folded block scalars, block and flow style)
 *   SPM-2 every todo file under `_ai`: live, archived and deleted siblings, `workspace.todo.yaml`, a session list;
 *         `local/` not entered; a dry run writes nothing; a second run changes nothing
 *   SPM-3 the migration names the step and stamps format version 16; a file that does not parse is a problem
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { parse } from 'yaml';

import { foldScopeProjectsInText, migrateScopeProject, todoFilesUnder, SCOPE_PROJECT_FORMAT_VERSION } from '../scopeProjectMigration';
import { migrateAiFormats } from '../aiFormatMigration';
import { AI_FORMAT_VERSION } from '../aiFormatVersion';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261222_01a_cex8b_spm-')));
after(() => { fs.rmSync(SANDBOX, { recursive: true, force: true }); });

const put = (rel: string, text: string): string => {
    const file = path.join(SANDBOX, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
};

const FILE = `# The quest's todos.
scope:
  project: q1_app
  area: planning
todos:
  - id: a1
    title: one project, no list
    description: >-
      A folded description that a YAML writer would re-flow when it writes the
      document again.
    scope:
      project: tom_core
      module: mcp_auth
  - id: a2
    title: the list lacks it
    scope:
      project: tom_ext
      projects:
        - tom_core
  - id: a3
    title: the list holds it
    scope: {project: tom_core, projects: [tom_core, utils]}
  - id: a4
    title: an empty one
    scope:
      project: ''
      area: ui
  - id: a5
    title: a flow list lacks it, a flow map without a list
    scope:
      project: lib/x
      projects: [utils]
  - id: a6
    scope: {area: ui, project: tom_core}
  - id: a7
    title: untouched
    scope:
      projects: [utils]
`;

/** FILE with every scope folded: what the step writes, byte for byte. */
const FOLDED = `# The quest's todos.
scope:
  projects:
    - q1_app
  area: planning
todos:
  - id: a1
    title: one project, no list
    description: >-
      A folded description that a YAML writer would re-flow when it writes the
      document again.
    scope:
      projects:
        - tom_core
      module: mcp_auth
  - id: a2
    title: the list lacks it
    scope:
      projects:
        - tom_ext
        - tom_core
  - id: a3
    title: the list holds it
    scope: {projects: [tom_core, utils]}
  - id: a4
    title: an empty one
    scope:
      area: ui
  - id: a5
    title: a flow list lacks it, a flow map without a list
    scope:
      projects: [lib/x, utils]
  - id: a6
    scope: {area: ui, projects: [tom_core]}
  - id: a7
    title: untouched
    scope:
      projects: [utils]
`;

describe('scope.project retired into scope.projects', () => {
    test('SPM-1: one file, as splices into its text', () => {
        const { text, folded } = foldScopeProjectsInText(FILE);
        assert.deepEqual(folded, [
            { id: '(file)', project: 'q1_app', added: true },
            { id: 'a1', project: 'tom_core', added: true },
            { id: 'a2', project: 'tom_ext', added: true },
            { id: 'a3', project: 'tom_core', added: false },
            { id: 'a4', project: '', added: false },
            { id: 'a5', project: 'lib/x', added: true },
            { id: 'a6', project: 'tom_core', added: true },
        ]);
        assert.equal(text, FOLDED, 'nothing but the scopes changes: comments, folded scalars, block and flow style kept');
        const parsed = parse(text) as { scope: unknown; todos: Array<{ scope: Record<string, unknown> }> };
        assert.deepEqual(parsed.scope, { projects: ['q1_app'], area: 'planning' });
        assert.deepEqual(foldScopeProjectsInText(text), { text, folded: [] }, 'nothing left to fold');
        assert.equal(foldScopeProjectsInText('todos:\n  - id: q\n    scope:\n      project: "odd name"\n').text,
            'todos:\n  - id: q\n    scope:\n      projects:\n        - "odd name"\n', 'a name that needs quotes is quoted');
    });

    test('SPM-2: every todo file under _ai', () => {
        const ai = path.join(SANDBOX, 'ai2');
        const files = [
            put('ai2/quests/q1/todos.q1.todo.yaml', FILE),
            put('ai2/quests/q1/todos-archived.q1.todo.yaml', 'todos:\n  - id: b1\n    scope:\n      project: old\n'),
            put('ai2/quests/q1/todos-deleted.q1.todo.yaml', 'todos:\n  - id: b2\n    scope:\n      project: gone\n'),
            put('ai2/workspace.todo.yaml', 'todos:\n  - id: w1\n    scope:\n      project: ws\n'),
            put('ai2/quests/q1/history/host/sessions/s1/session-todos.todo.yaml', 'todos:\n  - id: wt-1\n    scope:\n      project: sess\n'),
        ];
        const local = put('ai2/local/x.todo.yaml', 'todos:\n  - id: l1\n    scope:\n      project: local\n');
        assert.deepEqual(todoFilesUnder(ai), [...files].sort(), 'local/ is not entered');
        const before = files.map((f) => fs.readFileSync(f, 'utf8'));
        const changes: string[] = [];
        const dry = migrateScopeProject({ aiRoot: ai, apply: false, change: (q, d) => changes.push(`${q}: ${d}`), problem: (q, d) => assert.fail(`${q}: ${d}`) });
        assert.equal(dry, 11);
        assert.deepEqual(files.map((f) => fs.readFileSync(f, 'utf8')), before, 'a dry run writes nothing');
        assert.ok(changes.some((c) => /^\(workspace\): workspace\.todo\.yaml: scope\.project folded into scope\.projects in 1 scope/.test(c)), changes.join('\n'));
        assert.ok(changes.some((c) => /^q1: quests\/q1\/todos\.q1\.todo\.yaml: .* in 7 scope\(s\) \(5 added to the list\)/.test(c)), changes.join('\n'));
        assert.equal(migrateScopeProject({ aiRoot: ai, apply: true, change: () => undefined, problem: () => undefined }), 11);
        for (const f of files) { assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /^\s*project:/m, f); }
        assert.match(fs.readFileSync(files[3], 'utf8'), /projects:\n\s+- ws/);
        assert.equal(fs.readFileSync(files[0], 'utf8'), FOLDED, 'the file written byte for byte as the splices make it');
        assert.match(fs.readFileSync(local, 'utf8'), /project: local/, 'local/ untouched');
        assert.equal(migrateScopeProject({ aiRoot: ai, apply: true, change: () => assert.fail('changed again'), problem: () => undefined }), 0, 'idempotent');
    });

    test('SPM-3: the migration step and the stamp', () => {
        assert.equal(AI_FORMAT_VERSION, SCOPE_PROJECT_FORMAT_VERSION);
        const ai = path.join(SANDBOX, 'ai3');
        put('ai3/quests/q1/todos.q1.todo.yaml', 'todos:\n  - id: c1\n    scope:\n      project: tom_core\n');
        put('ai3/format-version.yaml', 'version: 15\ndate: 2026-12-11\n');
        const result = migrateAiFormats({ aiRoot: ai, apply: true, hostSlug: 'host', today: '2026-12-22', root: SANDBOX, merge: () => undefined });
        assert.ok(result.changes.some((c) => c.step === 'scope-project' && /scope\.project folded/.test(c.detail)), JSON.stringify(result.changes));
        assert.deepEqual(result.problems, []);
        assert.match(fs.readFileSync(path.join(ai, 'format-version.yaml'), 'utf8'), /version: 16/);
        assert.doesNotMatch(fs.readFileSync(path.join(ai, 'quests/q1/todos.q1.todo.yaml'), 'utf8'), /project:/);
        put('ai3/quests/q1/todos-deleted.q1.todo.yaml', 'todos:\n  - id: c2\n    scope:\n      project: [unclosed\n');
        const broken: string[] = [];
        migrateScopeProject({ aiRoot: ai, apply: true, change: () => undefined, problem: (q, d) => broken.push(`${q}: ${d}`) });
        assert.match(broken.join('\n'), /^q1: quests\/q1\/todos-deleted\.q1\.todo\.yaml: does not parse/);
    });
});
