/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The field placeholders of a todo context (utils/todoFieldPlaceholders.ts, collab_execution 04_cex2), through the
 * variable resolver (utils/variableResolver.ts resolveDynamicKey) inside runWithTodoContext.
 *
 *   FP-1 each prefix (`todo-`, `todogroup-`, `release-`, `issue-`), `-id`, `-quest`, `-yaml`, a dotted field, a list
 *        as YAML, a missing field; outside a context every one is '' and other placeholders are untouched
 *   FP-2 the release todo in the chain: through a release phase todo and a nested group, and through a pointer; the
 *        record itself; none
 *   FP-3 the context: a pointer's record is the current todo; a group or release todo of another quest is left out;
 *        `${release-version}` / `${release-folder}` from the release run, '' outside one
 *   FP-4 the four input templates are seeded, each naming its record and `${userMessage}`
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as YAML from 'yaml';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { resolveVariables } from '../variableResolver.js';
import { buildTodoContext, releaseInChain, runWithTodoContext, type TodoContext } from '../todoFieldPlaceholders.js';
import { memoryTodoSource, TodoResolver } from '../todoResolver.js';
import { ensureSeededUserMessageTemplates, PROCESS_INPUT_TEMPLATE_IDS, type SeedableConfig } from '../userMessageTemplateSeeds.js';

const expand = (text: string, ctx?: TodoContext): string => runWithTodoContext(ctx, () => resolveVariables(text, { includeEditor: false, values: { userMessage: 'U' } }));

const FILES = {
    q: {
        'todos.q.todo.yaml': YAML.stringify({ todos: [
            { id: 'rel', title: 'The release', status: 'group', group_kind: 'release', release: 'p@1.2.0', comprised_of: ['ph'] },
            { id: 'ph', title: 'Build phase', status: 'group', group_kind: 'release_phase', comprised_of: ['grp'] },
            { id: 'grp', title: 'The group', status: 'group', comprised_of: ['inner', 'ptr'] },
            { id: 'inner', title: 'Inner group', status: 'group', comprised_of: ['t1'] },
            { id: 't1', title: 'Deep todo', status: 'not-started', scope: { projects: ['tom_a', 'tom_b'] }, tags: ['x', 'y'], issue: { title: 'Crash on save', url: 'https://example.org/12', labels: ['bug'] } },
            { id: 'ptr', ref: 'o/rec' },
            { id: 'lone', title: 'No release', status: 'not-started' },
        ] }),
    },
    o: {
        'todos.o.todo.yaml': YAML.stringify({ todos: [
            { id: 'rec', title: 'The record in o', status: 'in-progress' },
            { id: 'ogroup', title: 'Other group', status: 'group', comprised_of: ['q/lone'] },
            { id: 'orel', title: 'Other release', status: 'group', group_kind: 'release', comprised_of: ['ogroup'] },
        ] }),
    },
};
const source = memoryTodoSource(FILES);
const resolver = (): TodoResolver => new TodoResolver(source);

describe('the field placeholders', () => {
    test('TFP-1: the prefixes and the fields', () => {
        const ctx = buildTodoContext(resolver(), source.quests(), { quest: 'q', todoId: 't1', groupId: 'grp' });
        assert.equal(expand('${todo-id} ${todo-quest} ${todo-title}', ctx), 't1 q Deep todo');
        assert.equal(expand('${todo-scope.projects}', ctx), '- tom_a\n- tom_b', 'a dotted field; a list as YAML');
        assert.equal(expand('[${todo-nothing}] [${todo-scope.nothing.deeper}]', ctx), '[] []', 'missing fields');
        assert.equal(expand('${todogroup-id}: ${todogroup-title}', ctx), 'grp: The group');
        assert.equal(expand('${release-id} ${release-release}', ctx), 'rel p@1.2.0');
        assert.equal(expand('${issue-title} ${issue-url} ${issue-labels}', ctx), 'Crash on save https://example.org/12 - bug');
        assert.match(expand('${todo-yaml}', ctx), /^id: t1\ntitle: Deep todo\n[\s\S]*scope:\n {2}projects:\n {4}- tom_a/);
        assert.equal(expand('${userMessage} ${todo-id}', undefined), 'U ', 'outside a context: empty');
        assert.equal(expand('${release-version}/${release-folder}/${issue-title}', undefined), '//');
        assert.equal(expand('${todo}', ctx), '', 'the chat variable `todo` is not a field placeholder');
    });

    test('TFP-2: the release todo in the chain', () => {
        const r = resolver();
        assert.equal(releaseInChain(r, source.quests(), 'q', 't1')?.entry.id, 'rel', 'todo → inner group → group → release phase → release');
        assert.equal(releaseInChain(r, source.quests(), 'q', 'ptr')?.entry.id, 'rel', 'a pointer: its record\'s chain, through the pointer member');
        assert.equal(releaseInChain(r, source.quests(), 'o', 'rec')?.entry.id, 'rel', 'the record reached through a pointer in q');
        assert.equal(releaseInChain(r, source.quests(), 'q', 'rel')?.entry.id, 'rel', 'the release todo itself');
        assert.equal(releaseInChain(r, source.quests(), 'q', 'nope'), undefined);
    });

    test('TFP-3: the context', () => {
        const ptr = buildTodoContext(resolver(), source.quests(), { quest: 'q', todoId: 'ptr' });
        assert.equal(expand('${todo-id} ${todo-quest} ${todo-title}', ptr), 'rec o The record in o', 'a pointer\'s record is the current one');
        assert.equal(expand('${release-id}', ptr), 'rel');
        const lone = buildTodoContext(resolver(), source.quests(), { quest: 'q', todoId: 'lone' });
        assert.equal(expand('[${release-id}]', lone), '[]', 'its release todo lives in another quest: left out');
        assert.equal(buildTodoContext(resolver(), source.quests(), { quest: 'q', groupId: 'o/ogroup' }).group, undefined, 'a group of another quest: left out');
        const inRun = buildTodoContext(resolver(), source.quests(), { quest: 'q', todoId: 't1', releaseRun: { version: '1.2.0', folder: 'releases/p/1.2.0' } });
        assert.equal(expand('${release-version} ${release-folder}', inRun), '1.2.0 releases/p/1.2.0');
        assert.equal(expand('[${release-version}]', buildTodoContext(resolver(), source.quests(), { quest: 'q', todoId: 't1' })), '[]', 'outside a release run');
        let calls = 0;
        const lazy = (): TodoContext => { calls++; return ptr; };
        assert.equal(runWithTodoContext(lazy, () => resolveVariables('${todo-id}${todo-id}', { includeEditor: false })), 'recrec');
        assert.equal(calls, 1, 'a lazy context is computed once per expansion');
    });

    test('TFP-4: the input templates are seeded', () => {
        const config: SeedableConfig = {};
        ensureSeededUserMessageTemplates(config, 'execute body');
        const seeded = config.anthropic!.userMessageTemplates!;
        for (const id of PROCESS_INPUT_TEMPLATE_IDS) {
            const t = seeded.find((x) => x.id === id);
            assert.ok(t, id);
            assert.match(t!.template!, /\$\{(todo|todogroup|issue)-yaml\}[\s\S]*\$\{userMessage\}$/, id);
        }
        assert.match(seeded.find((x) => x.id === 'process-input-release-todo')!.template!, /\$\{release-release\}[\s\S]*\$\{release-version\}/);
        const again = ensureSeededUserMessageTemplates(config, 'execute body');
        assert.equal(again.length, 0, 'once');
    });
});
