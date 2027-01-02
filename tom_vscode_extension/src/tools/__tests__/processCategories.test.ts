/**
 * Process categories, optional gates and `decidedBy` (collab_execution part categories, 03_cex1): the validator
 * (utils/processDefinition.ts), the schema (config/process.schema.json), the engine without a gate, and the tools
 * tomAi_listProcesses / tomAi_getProcess (tools/quest-process-tools.ts).
 *
 *   PC-1 categories: the enum, `x-…` experiments, at least one, no duplicates, unknown names, the retired
 *        master-control / feature-master / issue-execution refused (rules and schema); `[other]` without the key;
 *        `group` free text; a category's default process is the process of its name
 *   PC-2 optional gates: a phase without a gate, the single-prompt process (valid, its moves finish the process,
 *        written back without a gate); a post-gate step without a gate refused
 *   PC-3 decidedBy: user | agent (default agent) on a gate and a user-mode decision; userFirst (the allowed minutes)
 *        and deputy; both refused with user; refused on a plain step and on an auto / judge decision; written back
 *   PC-4 the notes: info for a gate without decidedBy; warnings for an execution process with a user-action step,
 *        a gate or a decision marked for the user; none of them in a user process; notes never invalidate
 *   PC-5 the processes under `_ai/processes/` still load, as `[other]` unless they say otherwise
 *   PC-6 tomAi_listProcesses: categories, processType, group, a gate's decidedBy; the category and group filters
 *        with defaultProcess; tomAi_getProcess shows them
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import Ajv2020 from 'ajv/dist/2020';

import { withTiming } from './_timing.js';
import { getProcessImpl, listProcessesImpl, type ProcessToolDeps } from '../quest-process-tools.js';
import { ProcessRepository } from '../../utils/processRepository.js';
import {
    EMPTY_PROCESS_STATE,
    availableMoves,
    categoriesOf,
    deciderOf,
    defaultProcessOfCategory,
    isExecutionProcess,
    parseProcessYaml,
    phaseSteps,
    selectProcess,
    stringifyProcessDefinition,
    validateProcessDefinition,
    type ProcessDefinition,
} from '../../utils/processDefinition.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const EXT = path.resolve(__dirname, '..', '..', '..');
const WS = path.resolve(EXT, '..', '..', '..');
const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261208_03_cex1_categories-')));
after(() => { fs.rmSync(ROOT, { recursive: true, force: true }); });

const schema = JSON.parse(fs.readFileSync(path.join(EXT, 'src', 'config', 'process.schema.json'), 'utf8'));
const schemaValid = new Ajv2020({ allErrors: true, strict: false }).compile(schema);

const errors = (raw: unknown): string[] => validateProcessDefinition(raw).errors.map((e) => `${e.path}: ${e.message}`);
const notes = (raw: unknown): string[] => (validateProcessDefinition(raw).notes ?? []).map((n) => `${n.severity} ${n.path}`);
const one = (extra: object = {}, gate: object | undefined = { id: 'g', decidedBy: 'user' }): Json =>
    ({ id: 'p', ...extra, phases: [{ id: 'a', steps: [{ id: 's' }], ...(gate ? { gate } : {}) }] });

describe('process categories, optional gates and decidedBy', () => {
    test('PRCA-1: categories and group', () => {
        assert.deepEqual(errors(one({ categories: ['chat-prompt-execution', 'release-master', 'x-try-it'] })), []);
        assert.equal(schemaValid(one({ categories: ['todo-execution', 'x-try-it'], group: 'Specs' })), true, JSON.stringify(schemaValid.errors));
        assert.deepEqual(errors(one({ categories: [] })), ['categories: a list of at least one category: todo-execution, queued-prompt-execution, chat-prompt-execution, issue-acceptance, release-master, quest-master, quest-keeper, planning, user-process, deployment, other (or x-… for experiments)']);
        assert.deepEqual(errors(one({ categories: ['other', 'other'] })), ['categories[1]: "other" is listed twice']);
        assert.match(errors(one({ categories: ['planing'] }))[0], /^categories\[0\]: no category "planing"/);
        for (const retired of ['master-control', 'feature-master', 'issue-execution']) {
            assert.match(errors(one({ categories: [retired] }))[0], new RegExp(`^categories\\[0\\]: there is no category "${retired}": .*release-master`));
            assert.equal(schemaValid(one({ categories: [retired] })), false, `${retired}: the schema refuses it too`);
        }
        assert.deepEqual(errors(one({ group: '' })), ['group: the group\'s name (free text), or leave it out']);
        assert.deepEqual(categoriesOf(one() as ProcessDefinition), ['other'], 'without the key: [other]');
        assert.deepEqual(categoriesOf(one({ categories: ['planning'] }) as ProcessDefinition), ['planning']);
        assert.equal(isExecutionProcess(one({ categories: ['user-process', 'quest-keeper'] }) as ProcessDefinition), true);
        assert.equal(isExecutionProcess(one() as ProcessDefinition), false);
        assert.equal(isExecutionProcess(one({ categories: ['planning'] }) as ProcessDefinition), true);
        const procs = [{ id: 'quest-keeper' }, { id: 'other_one' }];
        assert.equal(defaultProcessOfCategory('quest-keeper', procs)?.id, 'quest-keeper');
        assert.equal(defaultProcessOfCategory('planning', procs), undefined, 'none: no default');
        const def = validateProcessDefinition(one({ categories: ['planning'], group: 'Weekly' })).definition!;
        assert.match(stringifyProcessDefinition(def), /^id: p\ncategories:\n  - planning\ngroup: Weekly\n/, 'written back after id and name');
    });

    test('PRCA-2: optional gates', () => {
        const single = { id: 'single', phases: [{ id: 'only', steps: [{ id: 'do', prompt: 'Do it.' }] }] };
        assert.deepEqual(errors(single), [], 'a single-prompt process');
        assert.equal(schemaValid(single), true, JSON.stringify(schemaValid.errors));
        const def = validateProcessDefinition(single).definition!;
        assert.deepEqual(phaseSteps(def.phases[0]).map((e) => `${e.kind}:${e.step.id}`), ['step:do']);
        const after = availableMoves(def, selectProcess(def)).find((m) => m.kind === 'proceed')!.target;
        const moves = availableMoves(def, after);
        assert.ok(moves.some((m) => m.kind === 'finish-process'), JSON.stringify(moves.map((m) => m.kind)));
        assert.ok(!moves.some((m) => m.kind === 'gate-passed' || m.kind === 'gate-failed'), 'no gate to pass');
        assert.doesNotMatch(stringifyProcessDefinition(def), /gate/);
        const two = { id: 't', phases: [{ id: 'a', steps: [{ id: 's' }] }, { id: 'b', steps: [{ id: 'u' }], gate: { id: 'g', decidedBy: 'user' } }] };
        assert.deepEqual(errors(two), [], 'a phase without a gate before one with');
        assert.deepEqual(errors({ id: 'x', phases: [{ id: 'a', steps: [{ id: 's' }], postGate: { id: 'p' } }] }),
            ['phases[0].postGate: a post-gate step follows a passed gate: give the phase a gate, or make the step one of its steps']);
    });

    test('PRCA-3: decidedBy, userFirst and deputy', () => {
        assert.deepEqual(errors(one({}, { id: 'g', decidedBy: 'agent', userFirst: 15, deputy: 'coordinator' })), []);
        assert.equal(schemaValid(one({}, { id: 'g', decidedBy: 'agent', userFirst: 15, deputy: 'questKeeper' })), true, JSON.stringify(schemaValid.errors));
        assert.deepEqual(errors(one({}, { id: 'g', decidedBy: 'judge' })), ['phases[0].gate.decidedBy: "user" (the user only) or "agent" (an agent may decide it; the default)']);
        assert.deepEqual(errors(one({}, { id: 'g', userFirst: 7 })), ['phases[0].gate.userFirst: the minutes the user has first: one of 0, 1, 3, 5, 15, 30, 60, 120']);
        assert.deepEqual(errors(one({}, { id: 'g', deputy: 'boss' })), ['phases[0].gate.deputy: "judge" (the default), "coordinator" or "questKeeper"']);
        assert.deepEqual(errors(one({}, { id: 'g', decidedBy: 'user', userFirst: 5, deputy: 'judge' })), [
            'phases[0].gate.userFirst: decidedBy: user is the user\'s alone — no agent and no deputy decides it',
            'phases[0].gate.deputy: decidedBy: user is the user\'s alone — no agent and no deputy decides it',
        ]);
        assert.deepEqual(errors({ id: 'x', phases: [{ id: 'a', steps: [{ id: 's', decidedBy: 'user' }] }] }), ['phases[0].steps[0].decidedBy: unknown key'], 'only a gate or a decision');
        const decision = (d: object): Json => ({ id: 'x', phases: [{ id: 'a', steps: [{ id: 's' }, { id: 'd', decision: { targets: [{ to: 's' }], ...d } }] }] });
        assert.deepEqual(errors(decision({ decidedBy: 'user' })), [], 'a decision in user mode (the default)');
        assert.deepEqual(errors(decision({ mode: 'user', decidedBy: 'agent', userFirst: 3 })), []);
        assert.equal(schemaValid(decision({ mode: 'user', decidedBy: 'agent', deputy: 'judge' })), true, JSON.stringify(schemaValid.errors));
        assert.deepEqual(errors(decision({ mode: 'auto', decidedBy: 'user' })), ['phases[0].steps[1].decision.decidedBy: only a decision in user mode says who decides it; mode auto decides by itself']);
        assert.deepEqual(errors(decision({ mode: 'judge', deputy: 'judge' })), ['phases[0].steps[1].decision.deputy: only a decision in user mode says who decides it; mode judge decides by itself']);
        assert.equal(deciderOf(undefined), 'agent');
        assert.equal(deciderOf({}), 'agent', 'the default');
        assert.equal(deciderOf({ decidedBy: 'user' }), 'user');
        const def = validateProcessDefinition(one({}, { id: 'g', onFail: 's', decidedBy: 'agent', userFirst: 30, deputy: 'judge' })).definition!;
        assert.match(stringifyProcessDefinition(def), /gate:\n      id: g\n      onFail: s\n      decidedBy: agent\n      userFirst: 30\n      deputy: judge\n/);
        const withDecision = validateProcessDefinition(decision({ decidedBy: 'user' })).definition!;
        assert.equal(parseProcessYaml(stringifyProcessDefinition(withDecision)).definition!.phases[0].steps[1].decision!.decidedBy, 'user', 'read back');
    });

    test('PRCA-4: warnings and infos', () => {
        assert.deepEqual(notes(one({}, { id: 'g' })), ['info phases[0].gate'], 'a gate without decidedBy');
        assert.deepEqual(notes(one()), [], 'decidedBy given');
        assert.deepEqual(validateProcessDefinition(one({}, { id: 'g' })).errors, [], 'a note is no error');
        const userSteps = {
            id: 'x', categories: ['todo-execution'], input: { kind: 'todo' },
            phases: [{
                id: 'a',
                steps: [
                    { id: 'review', userAction: true },
                    { id: 'group', substeps: [{ id: 'one' }, { id: 'two', userAction: true }] },
                    { id: 'pick', decision: { decidedBy: 'user', targets: [{ to: 'review' }] } },
                ],
                gate: { id: 'g', decidedBy: 'user' },
            }],
        };
        assert.deepEqual(notes(userSteps), [
            'warning phases[0].steps[0].userAction',
            'warning phases[0].steps[1].substeps[1].userAction',
            'warning phases[0].steps[2].decision.decidedBy',
            'warning phases[0].gate.decidedBy',
        ]);
        assert.deepEqual(notes({ ...userSteps, categories: ['user-process'] }), [], 'a user process stops for the user by design');
        assert.deepEqual(notes({ ...userSteps, categories: undefined }), [], 'nor does `other`');
        assert.deepEqual(notes(one({ categories: ['todo-execution'], input: { kind: 'todo' } }, { id: 'g', decidedBy: 'agent' })), [], 'an agent gate');
    });

    test('PRCA-5: the processes under _ai/processes/ still load', { skip: fs.existsSync(path.join(WS, '_ai', 'processes')) ? false : 'no _ai/processes around this checkout' }, () => {
        const dir = path.join(WS, '_ai', 'processes');
        const ids = fs.readdirSync(dir).filter((id) => fs.existsSync(path.join(dir, id, `${id}.process.yaml`)));
        assert.ok(ids.includes('idea_to_todos') && ids.includes('tom_specs'), ids.join(', '));
        for (const id of ids) {
            const parsed = parseProcessYaml(fs.readFileSync(path.join(dir, id, `${id}.process.yaml`), 'utf8'));
            assert.deepEqual(parsed.errors, [], id);
            const def = parsed.definition!;
            if (!def.categories) { assert.deepEqual(categoriesOf(def), ['other'], `${id}: [other]`); }
            for (const phase of def.phases) {
                if (phase.gate && phase.gate.decidedBy === undefined) {
                    assert.equal(deciderOf(phase.gate), 'agent', `${id}/${phase.id}: an unmarked gate is agent-decided`);
                    assert.ok((parsed.notes ?? []).some((n) => n.severity === 'info' && n.path.endsWith('.gate')), `${id}: the info`);
                }
            }
        }
    });

    test('PRCA-6: tomAi_listProcesses and tomAi_getProcess', async () => {
        const processes = path.join(ROOT, 'processes');
        const write = (id: string, yaml: string): void => {
            fs.mkdirSync(path.join(processes, id), { recursive: true });
            fs.writeFileSync(path.join(processes, id, `${id}.process.yaml`), yaml);
        };
        write('planning', 'id: planning\ncategories: [planning]\ngroup: Weekly\nphases:\n  - id: a\n    steps:\n      - id: plan\n');
        write('review', 'id: review\ncategories: [user-process, planning]\nphases:\n  - id: a\n    steps:\n      - id: s\n    gate:\n      id: g\n      decidedBy: user\n');
        write('plain', 'id: plain\nphases:\n  - id: a\n    steps:\n      - id: s\n    gate:\n      id: g\n');
        write('broken', 'id: broken\nphases: []\n');
        const repo = new ProcessRepository(processes, path.join(ROOT, 'quests'));
        const deps = {
            list: () => repo.list(), activeQuest: () => 'q', state: () => ({ ...EMPTY_PROCESS_STATE }),
        } as unknown as ProcessToolDeps;
        const all = JSON.parse(await withTiming('tomAi_listProcesses:categories', () => listProcessesImpl(deps, {})));
        const byId = (r: Json): Record<string, Json> => Object.fromEntries(r.processes.map((p: Json) => [p.id, p]));
        assert.deepEqual(Object.keys(byId(all)).sort(), ['broken', 'plain', 'planning', 'review']);
        assert.deepEqual([byId(all).plain.categories, byId(all).plain.processType, 'group' in byId(all).plain], [['other'], 'prompt', false]);
        assert.deepEqual([byId(all).planning.categories, byId(all).planning.group], [['planning'], 'Weekly']);
        assert.equal(byId(all).plain.phases[0].steps.find((s: Json) => s.kind === 'gate').decidedBy, 'agent', 'unmarked: agent');
        assert.equal(byId(all).review.phases[0].steps.find((s: Json) => s.kind === 'gate').decidedBy, 'user');
        const planning = JSON.parse(await listProcessesImpl(deps, { category: 'planning' }));
        assert.deepEqual(planning.processes.map((p: Json) => p.id).sort(), ['planning', 'review'], 'a process with two categories is in both');
        assert.equal(planning.defaultProcess, 'planning', 'the process of the category\'s name');
        assert.deepEqual(JSON.parse(await listProcessesImpl(deps, { category: 'other' })).processes.map((p: Json) => p.id), ['plain'], 'unset: other; invalid ones left out');
        assert.equal(JSON.parse(await listProcessesImpl(deps, { category: 'user-process' })).defaultProcess, null);
        assert.deepEqual(JSON.parse(await listProcessesImpl(deps, { group: 'Weekly' })).processes.map((p: Json) => p.id), ['planning']);
        const got = JSON.parse(await withTiming('tomAi_getProcess:categories', () => getProcessImpl(deps, { id: 'review' })));
        assert.deepEqual([got.categories, got.processType], [['user-process', 'planning'], 'prompt']);
        assert.equal('categories' in JSON.parse(await getProcessImpl(deps, { id: 'broken' })), false, 'an invalid one: no categories');
    });
});
