/**
 * The Dart key rules reach a todo through its package type (07_cex8): the workspace's real aspect store
 * (`_ai/aspect_guidelines/`, `package_types/`) and guideline layers (the root's and the agent container's
 * `_agent_guidelines/aspects/`), a fixture todo naming packages, the send's aspect text.
 *
 *   DKR-1 a todo naming a Dart package gets the `dart` choice `packages` with the key rules of `dart/` (coding
 *         guidelines, clean code, unit tests) under their `## [file] …` headings; a todo naming only a TypeScript
 *         package does not get them
 *   DKR-2 the documents the headings name are there (the key rules point to files that exist)
 */

import * as fs from 'fs';
import * as path from 'path';
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as YAML from 'yaml';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { aspectsForSend } from '../aspectGuidelinesStore';
import { __setAspectChoiceDepsForTests, gatherAspectChoices, packageTypesOfProjects } from '../aspectChoiceLevels';
import { readPackageTypes } from '../packageTypesStore';
import { aspectFileLayers } from '../../utils/aspectChoiceFiles';
import { chainSourceOf } from '../../utils/aspectChainLevels';
import { memoryTodoSource, TodoResolver } from '../../utils/todoResolver';

const EXT = path.resolve(__dirname, '..', '..', '..');
const WORKSPACE = path.resolve(EXT, '..', '..', '..');
const ROOT = path.resolve(WORKSPACE, '..', '..', '..', '..');
const STORE = path.join(ROOT, '_ai', 'aspect_guidelines');
const KEY_RULES = ['[coding_guidelines.md] Dart code follows the Tom coding guidelines', '[clean_code_principles.md]', '[unit_tests.md]'];

describe('the Dart key rules', () => {
    const layers = aspectFileLayers(ROOT, WORKSPACE, (dir) => fs.existsSync(path.join(dir, 'AGENTS.md')));
    const types = readPackageTypes(STORE).types;

    function systemTextFor(t: { after(fn: () => void): void }, projects: string[]): string {
        __setAspectChoiceDepsForTests({
            aiRoot: () => undefined, runChoices: () => undefined, workspaceChoices: () => undefined,
            listedProjects: () => [
                { name: 'tom_build_base', language: 'dart', type: 'dart_package', natures: ['dart_package', 'buildkit', 'tom-framework'] },
                { name: 'tom_vscode_shared', language: 'typescript', type: 'typescript', natures: ['typescript', 'buildkit', 'tom-framework'] },
            ],
            packageTypeChoices: (type) => types.find((x) => x.type === type)?.aspects,
        });
        t.after(() => __setAspectChoiceDepsForTests(undefined));
        // The fixture todo, read as the queue reads a stage's todo.
        // eslint-disable-next-line @typescript-eslint/naming-convention -- a todo file name
        const source = memoryTodoSource({ q: { 'todos.q.todo.yaml': YAML.stringify({ todos: [{ id: 't1', status: 'not-started', scope: { projects } }] }) } });
        const chain = chainSourceOf(new TodoResolver(source), source.quests(), { quest: 'q', todoId: 't1' });
        assert.deepEqual(chain.todoProjects, projects);
        const queued = { kind: 'todo' as const, stage: 'todo' as const, todoId: 't1', ...(chain.todoProjects ? { todoProjects: chain.todoProjects } : {}) };
        const choices = gatherAspectChoices({ role: '', queued });
        return aspectsForSend(STORE, 'direct', { systemSegments: [], userContent: 'Work the todo.' }, choices, (x) => x, layers, undefined, { named: true }).assembled.system;
    }

    test('DKR-1: through the package type', (t) => {
        assert.ok(packageTypesOfProjects, 'the listing seam');
        const dart = systemTextFor(t, ['tom_build_base']);
        assert.match(dart, /### Dart: packages/);
        for (const rule of KEY_RULES) { assert.ok(dart.includes(`## ${rule}`), rule); }
        const ts = systemTextFor(t, ['tom_vscode_shared']);
        for (const rule of KEY_RULES) { assert.ok(!ts.includes(rule), `not for a TypeScript package: ${rule}`); }
    });

    test('DKR-2: the named documents exist', () => {
        const text = fs.readFileSync(path.join(WORKSPACE, '_agent_guidelines', 'aspects', 'dart', 'packages.md'), 'utf8');
        const named = [...new Set([...text.matchAll(/\[([a-z_]+\.md)(?: §[^\]]*)?\]/g)].map((m) => m[1]))];
        assert.ok(named.length >= 10, named.join(', '));
        const missing = named.filter((f) => !fs.existsSync(path.join(WORKSPACE, '_agent_guidelines', 'dart', f))).sort();
        assert.equal(missing.length, 0, `named but not in _agent_guidelines/dart/ (${missing.length}): ${missing.join(', ')}`);
    });
});
