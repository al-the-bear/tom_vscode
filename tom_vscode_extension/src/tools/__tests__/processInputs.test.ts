/**
 * The process `input`, the loop step and `revisioning_mode` (collab_execution part process-inputs, 03_cex2): the
 * validator (utils/processDefinition.ts), the schema (config/process.schema.json), the helpers, and the family
 * validation of tomAi_validateProcess (tools/process-write-tools.ts).
 *
 *   PI-1 input: {kind, template}, the default prompt, refused shapes; the process type
 *   PI-2 the input a category takes: todo-execution release-todo | group | todo; the prompt and standard-run
 *        categories prompt; issue-acceptance issue
 *   PI-3 revisioning_mode: one or a list, known modes, no duplicates, only on a todo-execution process
 *   PI-4 the loop step: over groups only in a release-todo process naming a group process, over todos only in a
 *        group process naming a todo process; the named process exists, is todo-execution and works in every mode
 *        the outer one declares; no prompt of its own; not on a gate or post-gate step; written back
 *   PI-5 subprocesses and branches of an execution process fit its level
 *   PI-6 isReleaseTodoProcess / isTodoWorkTypeProcess
 *   PI-7 tomAi_validateProcess with drafts: a release-todo process looping over a group process looping over a
 *        todo process, valid together and not alone; a broken sibling reported on its own; ids drafted twice
 */

/* eslint-disable @typescript-eslint/naming-convention -- the YAML key revisioning_mode */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import Ajv2020 from 'ajv/dist/2020';

import { withTiming } from './_timing.js';
import { validateProcessImpl, type ProcessWriteDeps } from '../process-write-tools.js';
import {
    inputKindOf,
    isReleaseTodoProcess,
    isTodoWorkTypeProcess,
    parseProcessYaml,
    processTypeOf,
    stringifyProcessDefinition,
    validateProcessDefinition,
    type ProcessDefinition,
} from '../../utils/processDefinition.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const EXT = path.resolve(__dirname, '..', '..', '..');
const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261208_03_cex2_inputs-')));
after(() => { fs.rmSync(ROOT, { recursive: true, force: true }); });

const schema = JSON.parse(fs.readFileSync(path.join(EXT, 'src', 'config', 'process.schema.json'), 'utf8'));
const schemaValid = new Ajv2020({ allErrors: true, strict: false }).compile(schema);

/** A one-step process with these top-level keys and steps. */
const proc = (id: string, top: object, steps: object[] = [{ id: 's', prompt: 'Do it.' }]): Json => ({ id, ...top, phases: [{ id: 'a', steps }] });
const TODO_EXEC = { categories: ['todo-execution'] };
const releaseTodo = (loop: object, extra: object = {}): Json =>
    proc('release_run', { ...TODO_EXEC, input: { kind: 'release-todo' }, ...extra }, [{ id: 'check', prompt: 'Check.' }, { id: 'groups', loop }]);
const groupProc = (loop: object, extra: object = {}): Json =>
    proc('group_main', { ...TODO_EXEC, input: { kind: 'group' }, ...extra }, [{ id: 'todos', loop }]);
const todoProc = (extra: object = {}): Json => proc('todo_main', { ...TODO_EXEC, input: { kind: 'todo' }, ...extra });

const known = (...defs: Json[]): ((id: string) => ProcessDefinition | undefined) => (id) => defs.find((d) => d.id === id);
const errors = (raw: unknown, processOf?: (id: string) => ProcessDefinition | undefined): string[] =>
    validateProcessDefinition(raw, processOf ? { processOf } : {}).errors.map((e) => `${e.path}: ${e.message}`);

describe('process input, loop and revisioning mode', () => {
    test('PRIN-1: input', () => {
        assert.deepEqual(errors(proc('p', { input: { kind: 'issue', template: 'process-input-issue' } })), []);
        assert.equal(schemaValid(proc('p', { input: { kind: 'issue', template: 'process-input-issue' } })), true, JSON.stringify(schemaValid.errors));
        assert.deepEqual(errors(proc('p', { input: { kind: 'feature' } })), ['input.kind: one of prompt, todo, group, release-todo, issue'], 'feature became release-todo');
        assert.equal(schemaValid(proc('p', { input: { kind: 'feature' } })), false);
        assert.deepEqual(errors(proc('p', { input: 'todo' })), ['input: {kind: prompt | todo | group | release-todo | issue, template}']);
        assert.deepEqual(errors(proc('p', { input: { kind: 'todo', template: '', extra: 1 } })), ['input.extra: unknown key', 'input.template: an input template id']);
        assert.equal(inputKindOf(proc('p', {})), 'prompt', 'default {kind: prompt}');
        assert.equal(processTypeOf(proc('p', { input: { kind: 'group' } })), 'group');
        const def = validateProcessDefinition(proc('p', { ...TODO_EXEC, input: { kind: 'todo', template: 't' }, revisioning_mode: ['main'] })).definition!;
        assert.match(stringifyProcessDefinition(def), /^id: p\ncategories:\n  - todo-execution\ninput:\n  kind: todo\n  template: t\nrevisioning_mode:\n  - main\nphases:/);
    });

    test('PRIN-2: the input a category takes', () => {
        for (const kind of ['release-todo', 'group', 'todo']) { assert.deepEqual(errors(proc('p', { ...TODO_EXEC, input: { kind } })), [], kind); }
        assert.deepEqual(errors(proc('p', TODO_EXEC)), ['input: a todo-execution process takes input release-todo | group | todo; this one has none (prompt) (categories[0])']);
        assert.deepEqual(errors(proc('p', { ...TODO_EXEC, input: { kind: 'issue' } })), ['input.kind: a todo-execution process takes input release-todo | group | todo; this one has issue (categories[0])']);
        for (const c of ['queued-prompt-execution', 'chat-prompt-execution', 'planning', 'quest-keeper', 'quest-master', 'release-master']) {
            assert.deepEqual(errors(proc('p', { categories: [c] })), [], `${c}: prompt by default`);
            assert.match(errors(proc('p', { categories: [c], input: { kind: 'todo' } }))[0], new RegExp(`a ${c} process takes input prompt`));
        }
        assert.deepEqual(errors(proc('p', { categories: ['issue-acceptance'], input: { kind: 'issue' } })), []);
        assert.match(errors(proc('p', { categories: ['issue-acceptance'] }))[0], /a issue-acceptance process takes input issue/);
        assert.deepEqual(errors(proc('p', { categories: ['user-process'], input: { kind: 'todo' } })), [], 'a user process takes any input');
        assert.deepEqual(errors(proc('p', { input: { kind: 'group' } })), [], 'so does other');
    });

    test('PRIN-3: revisioning_mode', () => {
        const todo = (m: unknown): Json => proc('p', { ...TODO_EXEC, input: { kind: 'todo' }, revisioning_mode: m });
        assert.deepEqual(errors(todo('main')), []);
        assert.deepEqual(errors(todo(['releasebranch-strict', 'releasebranch-free'])), []);
        assert.equal(schemaValid(todo(['main', 'releasebranch-free'])), true, JSON.stringify(schemaValid.errors));
        assert.deepEqual(errors(todo('feature-branch')), ['revisioning_mode: no revisioning mode "feature-branch": main, releasebranch-strict, releasebranch-free, or a list of them']);
        assert.equal(schemaValid(todo('feature-branch')), false);
        assert.deepEqual(errors(todo(['main', 'main'])), ['revisioning_mode[1]: "main" is listed twice']);
        assert.deepEqual(errors(todo([])), ['revisioning_mode: main, releasebranch-strict, releasebranch-free, or a list of them']);
        assert.deepEqual(errors(proc('p', { categories: ['user-process'], revisioning_mode: 'main' })), ['revisioning_mode: only a todo-execution process works in a revisioning mode']);
    });

    test('PRIN-4: the loop step', () => {
        const group = groupProc({ over: 'todos', process: 'todo_main' });
        const todo = todoProc();
        const of = known(group, todo);
        const release = releaseTodo({ over: 'groups', process: 'group_main', maxIterations: 50 });
        assert.deepEqual(errors(release, of), []);
        assert.deepEqual(errors(group, of), []);
        assert.equal(schemaValid(release), true, JSON.stringify(schemaValid.errors));
        assert.deepEqual(errors(release), [], 'without the other processes: the shape and the level only');
        // The level.
        assert.deepEqual(errors(groupProc({ over: 'groups', process: 'group_main' }), of),
            ['phases[0].steps[0].loop.over: a loop over groups runs in a process of input release-todo; this one has input group']);
        assert.match(errors(releaseTodo({ over: 'todos', process: 'todo_main' }), of)[0], /a loop over todos runs in a process of input group; this one has input release-todo/);
        assert.deepEqual(errors(releaseTodo({ over: 'groups', process: 'todo_main' }), of), ['phases[0].steps[1].loop.process: a loop over groups runs a process of input group; "todo_main" has input todo']);
        assert.deepEqual(errors(releaseTodo({ over: 'groups', process: 'nope' }), of), ['phases[0].steps[1].loop.process: no process "nope" under _ai/processes/']);
        const notExec = { ...group, categories: ['other'] };
        assert.deepEqual(errors(releaseTodo({ over: 'groups', process: 'group_main' }), known(notExec, todo)), ['phases[0].steps[1].loop.process: "group_main" is no todo-execution process (its categories: other)']);
        // The modes.
        const strict = releaseTodo({ over: 'groups', process: 'group_main' }, { revisioning_mode: ['main', 'releasebranch-strict'] });
        assert.deepEqual(errors(strict, known({ ...group, revisioning_mode: ['main'] }, todo)),
            ['phases[0].steps[1].loop.process: "group_main" does not work in the revisioning mode(s) releasebranch-strict this process declares']);
        assert.deepEqual(errors(strict, known({ ...group, revisioning_mode: ['releasebranch-strict', 'main', 'releasebranch-free'] }, todo)), []);
        assert.deepEqual(errors(strict, of), [], 'the inner process declares none');
        // The shape.
        assert.deepEqual(errors(releaseTodo({ over: 'phases', process: 'group_main', maxIterations: 0 }), of), [
            'phases[0].steps[1].loop.maxIterations: a whole number of at least 1',
            'phases[0].steps[1].loop.over: "groups" (the groups of the input release todo) or "todos" (the todos of the input group)',
        ]);
        assert.deepEqual(errors(proc('r', { ...TODO_EXEC, input: { kind: 'release-todo' } }, [{ id: 'l', prompt: 'x', loop: { over: 'groups', process: 'group_main', when: 1 } }]), of), [
            'phases[0].steps[0].loop.when: unknown key',
            'phases[0].steps[0].prompt: a loop step runs its process on each member and has no prompt, sub-steps, decision or processes of its own',
        ]);
        const onGate = { ...release, phases: [{ ...release.phases[0], gate: { id: 'g', decidedBy: 'user', loop: { over: 'groups', process: 'group_main' } } }] };
        assert.ok(errors(onGate, of).includes('phases[0].gate.loop: a gate checks the phase; put a loop step among the phase\'s steps'));
        const def = validateProcessDefinition(release, { processOf: of }).definition!;
        assert.match(stringifyProcessDefinition(def), /- id: groups\n {8}loop:\n {10}over: groups\n {10}process: group_main\n {10}maxIterations: 50\n/);
        assert.deepEqual(parseProcessYaml(stringifyProcessDefinition(def)).definition!.phases[0].steps[1].loop, { over: 'groups', process: 'group_main', maxIterations: 50 }, 'read back');
    });

    test('PRIN-5: subprocesses and branches fit the level', () => {
        const helper = proc('todo_helper', { ...TODO_EXEC, input: { kind: 'todo' } });
        const review = proc('review', { categories: ['user-process'] });
        const of = known(helper, review, groupProc({ over: 'todos', process: 'todo_main' }));
        const todo = (step: object): Json => proc('todo_main', { ...TODO_EXEC, input: { kind: 'todo' } }, [{ id: 's', prompt: 'x', ...step }]);
        assert.deepEqual(errors(todo({ subprocesses: ['todo_helper', 'review'] }), of), [], 'a todo process and a user process');
        assert.deepEqual(errors(todo({ branches: [{ process: 'group_main' }] }), of),
            ['phases[0].steps[0].branches[0]: "group_main" works on input group; an execution process at this level (input todo) starts only todo processes']);
        assert.deepEqual(errors(proc('free', { categories: ['user-process'] }, [{ id: 's', subprocesses: ['group_main'] }]), of), [], 'the rule holds only inside execution processes');
    });

    test('PRIN-6: the todo work type', () => {
        const rt = releaseTodo({ over: 'groups', process: 'g' });
        assert.equal(isReleaseTodoProcess(rt), true);
        assert.equal(isReleaseTodoProcess(groupProc({ over: 'todos', process: 't' })), false);
        assert.equal(isReleaseTodoProcess({ ...rt, categories: ['user-process'] }), false, 'only a todo-execution process');
        for (const def of [rt, groupProc({ over: 'todos', process: 't' }), todoProc()]) { assert.equal(isTodoWorkTypeProcess(def), true, def.id); }
        assert.equal(isTodoWorkTypeProcess(proc('p', { categories: ['planning'] })), false);
        assert.equal(isTodoWorkTypeProcess(proc('p', { input: { kind: 'todo' } })), false, 'a todo input outside todo-execution');
    });

    test('PRIN-7: tomAi_validateProcess with a family of drafts', async () => {
        fs.mkdirSync(path.join(ROOT, '_ai', 'processes'), { recursive: true });
        fs.mkdirSync(path.join(ROOT, '_ai', 'roles'), { recursive: true });
        const deps: ProcessWriteDeps = {
            workspaceRoot: ROOT, processesDir: path.join(ROOT, '_ai', 'processes'), rolesDir: path.join(ROOT, '_ai', 'roles'),
            processOf: () => undefined, write: () => ({ ok: true }),
        };
        const RELEASE = 'id: release_run\ncategories: [todo-execution]\ninput: {kind: release-todo}\nrevisioning_mode: [main]\nphases:\n  - id: run\n    steps:\n      - id: groups\n        loop: {over: groups, process: group_main}\n';
        const GROUP = 'id: group_main\ncategories: [todo-execution]\ninput: {kind: group}\nrevisioning_mode: [main, releasebranch-free]\nphases:\n  - id: run\n    steps:\n      - id: todos\n        loop: {over: todos, process: todo_main}\n';
        const TODO = 'id: todo_main\ncategories: [todo-execution]\ninput: {kind: todo}\nphases:\n  - id: do\n    steps:\n      - id: do\n        prompt: Do the todo.\n';
        const r = JSON.parse(await withTiming('tomAi_validateProcess:family', () => validateProcessImpl(deps, { drafts: [{ yaml: RELEASE }, { yaml: GROUP }, { yaml: TODO }] })));
        assert.deepEqual(r, {
            valid: true,
            drafts: [
                { valid: true, id: 'release_run', kind: 'process', exists: false, findings: [] },
                { valid: true, id: 'group_main', kind: 'process', exists: false, findings: [] },
                { valid: true, id: 'todo_main', kind: 'process', exists: false, findings: [] },
            ],
        });
        const alone = JSON.parse(await validateProcessImpl(deps, { yaml: RELEASE }));
        assert.deepEqual(alone.findings.map((f: Json) => `${f.source} ${f.path}`), ['rules phases[0].steps[0].loop.process'], 'alone, its group process is unknown');
        const broken = JSON.parse(await validateProcessImpl(deps, { drafts: [{ yaml: RELEASE }, { yaml: GROUP.replace('kind: group', 'kind: todo') }, { yaml: TODO }] }));
        assert.equal(broken.valid, false);
        assert.deepEqual(broken.drafts.map((d: Json) => d.findings.filter((f: Json) => f.severity === 'error').map((f: Json) => f.path)), [
            ['phases[0].steps[0].loop.process'], ['phases[0].steps[0].loop.over'], [],
        ], 'each draft with its own findings');
        const twice = JSON.parse(await validateProcessImpl(deps, { drafts: [{ yaml: TODO }, { yaml: TODO }] }));
        assert.deepEqual(twice.drafts[1].findings.map((f: Json) => f.message), ['"todo_main" is drafted twice in this family']);
        assert.match(JSON.parse(await validateProcessImpl(deps, { drafts: [{ yaml: TODO }], yaml: TODO })).error, /not both/);
        assert.match(JSON.parse(await validateProcessImpl(deps, { drafts: [] })).error, /non-empty list/);
    });
});
