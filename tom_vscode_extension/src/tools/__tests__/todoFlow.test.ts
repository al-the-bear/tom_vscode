/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The flow facet in the process tools and the flow tools (release_cycles 02b_rcy1a: tools/process-write-tools.ts,
 * tools/quest-process-tools.ts, tools/todo-flow-tools.ts, services/todoFlowService.ts), on a sandbox `_ai` with the
 * real todo manager under the vscode stub.
 *
 *   TFL-1 tomAi_validateProcess / tomAi_writeProcess with `flowYaml`: a state-only process (facet and description), a
 *         facet beside a definition, a broken facet's findings, a facet of another id; tomAi_listProcesses /
 *         tomAi_getProcess read it (`kind`, `flow`, `facet`, `flowYaml`)
 *   TFL-2 tomAi_getTodoProcesses: each entry with its position or status, its facet and the agent's next moves; a
 *         pointer resolved
 *   TFL-3 tomAi_setFlowStatus starts a state-only process the todo does not carry, then moves it; the history and the
 *         core status written, a note in the todo's notes
 *   TFL-4 a refused transition (a move only the user may make): nothing written, the moves allowed answered; an
 *         unknown flow; the actor of the service (`user`) may
 *   TFL-5 a write through a pointer writes the record, the pointer stays as it is
 *   TFL-6 the `on_event` items with `when: flow` and their `flow` / `from` / `to` filters: raised through the todo
 *         writer's hook and named in the answer; a reopen sets the core status back to `in-progress`
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261209_02b_rcy1a_tools-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const AI = path.join(WS, '_ai');
fs.mkdirSync(path.join(SANDBOX, '.tom'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_root.yaml'), 'root: true\n');
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

const NEGOTIATION_YAML = [
    'id: negotiation',
    'statuses:',
    '  - { id: drafted, label: Drafted }',
    '  - { id: sent, label: Sent }',
    '  - { id: agreed, label: Agreed, end: true }',
    '  - { id: refused, label: Refused, end: true }',
    'start: drafted',
    'transitions:',
    '  - { from: drafted, to: sent, by: [agent, user] }',
    '  - { from: sent, to: agreed, by: [user] }',
    '  - { from: sent, to: refused, by: [user, agent] }',
    '  - { from: refused, to: drafted, by: [user, agent], reopen: true }',
    'endMapping: { agreed: completed, refused: cancelled }',
    '',
].join('\n');

function put(rel: string, text: string): void {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
put('_ai/processes/negotiation/negotiation.flow.yaml', NEGOTIATION_YAML);
put('_ai/processes/negotiation/negotiation.md', '# Negotiation\n');
put('_ai/processes/todo_main/todo_main.process.yaml', 'id: todo_main\nphases:\n  - id: a\n    steps:\n      - id: s1\n        prompt: One.\n');
put('_ai/processes/todo_main/todo_main.md', '# Todo main\n');
put('_ai/quests/q1/overview.q1.md', '# Q1\n');
put('_ai/quests/q2/overview.q2.md', '# Q2\n');
put('_ai/quests/q1/todos.q1.todo.yaml', YAML.stringify({ todos: [
    { id: 'w1', title: 'Export', description: 'The export.', status: 'not-started',
        processes: [{ process: 'todo_main', position: { levels: [{ process: 'todo_main', phase: 'a', step: 's1' }], queuedBy: 'item-1' } }],
        on_event: [
            { when: 'flow', flow: 'negotiation', to: 'refused', instructions: 'Replan the export.' },
            { when: 'flow', flow: 'tracking', instructions: 'never' },
            { when: 'flow', from: 'refused', instructions: 'Reopened.' },
        ] },
    { id: 'x1', ref: 'q2/x1' },
] }));
put('_ai/quests/q2/todos.q2.todo.yaml', YAML.stringify({ todos: [
    { id: 'x1', title: 'Record', description: 'The record.', status: 'not-started', on_event: [{ when: 'flow', flow: 'negotiation', from: 'drafted', to: 'sent', instructions: 'Sent.' }] },
] }));

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, 'q1.code-workspace'), scheme: 'file' };

import { withTiming } from './_timing.js';
import { readAllTodos, setTodoEventHook, todoFileFormOf, updateTodoFromJson } from '../../managers/questTodoManager.js';
import { ALL_TODO_FILES } from '../../utils/todoArchiveNames.js';
import { raisedEvents } from '../../utils/todoEvents.js';
import { ProcessRepository } from '../../utils/processRepository.js';
import { EMPTY_PROCESS_STATE } from '../../utils/processDefinition.js';
import { validateProcessImpl, writeProcessImpl, type ProcessWriteDeps } from '../process-write-tools.js';
import { getProcessImpl, listProcessesImpl, type ProcessToolDeps } from '../quest-process-tools.js';
import { getTodoProcessesImpl, liveTodoFlowPorts, setFlowStatusImpl } from '../todo-flow-tools.js';
import { setFlowStatus } from '../../services/todoFlowService.js';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const processesDir = path.join(AI, 'processes');
const repo = new ProcessRepository(processesDir, path.join(AI, 'quests'));
const opened: string[] = [];
const writeDeps: ProcessWriteDeps = {
    workspaceRoot: WS, processesDir, rolesDir: path.join(AI, 'roles'),
    write: (def, description) => repo.save(def, description),
    writeFlow: (id, text, description) => repo.saveFlow(id, text, description),
    openEditor: (id) => { opened.push(id); },
};
const processDeps = { list: () => repo.list(), activeQuest: () => 'q1', state: () => ({ ...EMPTY_PROCESS_STATE }) } as unknown as ProcessToolDeps;

/** Every event the todo writers raised, as `<todo> <trigger>: <instructions>`. */
const raised: string[] = [];
setTodoEventHook((quest, before, afterTodo) => {
    for (const r of raisedEvents(todoFileFormOf(before), todoFileFormOf(afterTodo))) { raised.push(`${quest}/${afterTodo.id} ${r.trigger.kind}: ${r.event.instructions ?? ''}`); }
});

const todoOf = (quest: string, id: string): Json => todoFileFormOf(readAllTodos(quest, ALL_TODO_FILES).find((t) => t.id === id)) as Json;

after(() => {
    setTodoEventHook(undefined);
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

describe('the flow facet in the process tools, and the flow tools', () => {
    test('TFL-1: the process tools read, check and write flowYaml', async () => {
        const tracking = NEGOTIATION_YAML.replace('id: negotiation', 'id: tracking');
        const v = JSON.parse(await withTiming('tomAi_validateProcess:flowYaml', () => validateProcessImpl(writeDeps, { flowYaml: tracking })));
        assert.deepEqual([v.valid, v.id, v.kind, v.exists, v.findings], [true, 'tracking', 'flow', false, []]);
        const broken = JSON.parse(await validateProcessImpl(writeDeps, { flowYaml: NEGOTIATION_YAML.replace(', reopen: true }', ' }') }));
        assert.equal(broken.valid, false);
        assert.ok(broken.findings.some((f: Json) => f.source === 'flow' && f.path === 'flow.transitions[3]' && /reopen: true/.test(f.message)), JSON.stringify(broken.findings));
        const schema = JSON.parse(await validateProcessImpl(writeDeps, { flowYaml: 'id: x\nstart: a\n' }));
        assert.ok(schema.findings.every((f: Json) => f.source === 'schema' && f.path.startsWith('flow')), JSON.stringify(schema.findings));
        const def = 'id: shipping\nphases:\n  - id: a\n    steps:\n      - id: s1\n        prompt: Ship.\n';
        const mismatch = JSON.parse(await validateProcessImpl(writeDeps, { yaml: def, flowYaml: tracking }));
        assert.equal(mismatch.valid, false);
        assert.ok(mismatch.findings.some((f: Json) => f.path === 'flow.id' && /differs from the definition's id "shipping"/.test(f.message)));

        const w = JSON.parse(await withTiming('tomAi_writeProcess:flowYaml', () => writeProcessImpl(writeDeps, { flowYaml: tracking, description: '# Tracking' })));
        assert.deepEqual(w, { ok: true, id: 'tracking', kind: 'flow', replaced: false, files: ['_ai/processes/tracking/tracking.flow.yaml', '_ai/processes/tracking/tracking.md'], openedInEditor: false });
        assert.equal(fs.readFileSync(path.join(processesDir, 'tracking', 'tracking.md'), 'utf8'), '# Tracking\n');
        const both = JSON.parse(await writeProcessImpl(writeDeps, { yaml: def, flowYaml: NEGOTIATION_YAML.replace('id: negotiation', 'id: shipping'), description: '# Shipping' }));
        assert.deepEqual(both.files, ['_ai/processes/shipping/shipping.process.yaml', '_ai/processes/shipping/shipping.flow.yaml', '_ai/processes/shipping/shipping.md']);
        assert.deepEqual(opened, ['shipping'], 'a state-only process opens no editor');
        const refused = JSON.parse(await writeProcessImpl(writeDeps, { flowYaml: 'id: bad\n', description: '# Bad' }));
        assert.equal(refused.ok, false);
        assert.equal(fs.existsSync(path.join(processesDir, 'bad')), false);

        const list = JSON.parse(await listProcessesImpl(processDeps, {}));
        const byId = Object.fromEntries(list.processes.map((p: Json) => [p.id, p]));
        assert.deepEqual([byId.negotiation.kind, byId.negotiation.valid, byId.negotiation.flow.statuses], ['flow', true, ['drafted', 'sent', 'agreed (end)', 'refused (end)']]);
        assert.deepEqual([byId.shipping.kind, byId.shipping.flow.start], ['process', 'drafted']);
        assert.equal(byId.todo_main.flow, undefined);
        const got = JSON.parse(await getProcessImpl(processDeps, { id: 'negotiation' }));
        assert.deepEqual([got.kind, got.valid, got.definition, got.facet.start, got.flowYaml], ['flow', true, null, 'drafted', NEGOTIATION_YAML]);
        assert.equal(got.files.yaml, undefined);
        assert.match(got.files.flow, /negotiation\.flow\.yaml$/);
    });

    test('TFL-2: tomAi_getTodoProcesses', async () => {
        const out = JSON.parse(await withTiming('tomAi_getTodoProcesses:typical', () => getTodoProcessesImpl(liveTodoFlowPorts(), { quest: 'q1', todo: 'w1' })));
        assert.deepEqual([out.ok, out.quest, out.todo, out.status], [true, 'q1', 'w1', 'not-started']);
        assert.deepEqual(out.processes, [{ process: 'todo_main', kind: 'process', position: ['todo_main › a › s1'], queuedBy: 'item-1', history: [], facet: null }]);
        const pointer = JSON.parse(await getTodoProcessesImpl(liveTodoFlowPorts(), { quest: 'q1', todo: 'x1' }));
        assert.deepEqual([pointer.quest, pointer.todo, pointer.pointer, pointer.processes], ['q2', 'x1', 'q1/x1', []]);
        assert.equal(JSON.parse(await getTodoProcessesImpl(liveTodoFlowPorts(), { quest: 'q1', todo: 'nope' })).ok, false);
    });

    test('TFL-3: tomAi_setFlowStatus starts a state-only process and moves it', async () => {
        const start = JSON.parse(await withTiming('tomAi_setFlowStatus:start', () => setFlowStatusImpl(liveTodoFlowPorts(), { quest: 'q1', todo: 'w1', flow: 'negotiation', status: 'drafted', note: 'Drafted the terms.' })));
        assert.deepEqual([start.ok, start.started, start.from, start.to, start.by, start.end, start.coreStatus, start.coreStatusChanged], [true, true, null, 'drafted', 'agent', false, 'in-progress', true]);
        let todo = todoOf('q1', 'w1');
        assert.equal(todo.status, 'in-progress');
        const neg = todo.processes.find((p: Json) => p.process === 'negotiation');
        assert.equal(neg.status, 'drafted');
        assert.deepEqual(neg.history.map((h: Json) => [h.status, h.by]), [['drafted', 'agent']]);
        assert.match(neg.history[0].at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
        assert.match(todo.notes, /negotiation: started at drafted \(agent\): Drafted the terms\./);
        assert.ok(todo.processes.some((p: Json) => p.process === 'todo_main'), 'the other entry kept');
        const sent = JSON.parse(await setFlowStatusImpl(liveTodoFlowPorts(), { quest: 'q1', todo: 'w1', flow: 'negotiation', status: 'sent' }));
        assert.deepEqual([sent.from, sent.to, sent.coreStatusChanged], ['drafted', 'sent', false]);
        todo = todoOf('q1', 'w1');
        assert.deepEqual(todo.processes.find((p: Json) => p.process === 'negotiation').history.map((h: Json) => h.status), ['drafted', 'sent']);
        const view = JSON.parse(await getTodoProcessesImpl(liveTodoFlowPorts(), { quest: 'q1', todo: 'w1' }));
        const entry = view.processes.find((p: Json) => p.process === 'negotiation');
        assert.deepEqual([entry.kind, entry.status, entry.label, entry.end, entry.facet.next], ['flow', 'sent', 'Sent', false, [{ to: 'refused' }]]);
    });

    test('TFL-4: a refused transition', async () => {
        const before = fs.readFileSync(path.join(AI, 'quests', 'q1', 'todos.q1.todo.yaml'), 'utf8');
        const out = JSON.parse(await setFlowStatusImpl(liveTodoFlowPorts(), { quest: 'q1', todo: 'w1', flow: 'negotiation', status: 'agreed' }));
        assert.equal(out.ok, false);
        assert.match(out.error, /made by user, not by an agent; nothing was written/);
        assert.deepEqual([out.status, out.allowed], ['sent', [{ to: 'refused' }]]);
        assert.equal(fs.readFileSync(path.join(AI, 'quests', 'q1', 'todos.q1.todo.yaml'), 'utf8'), before, 'nothing written');
        assert.match(JSON.parse(await setFlowStatusImpl(liveTodoFlowPorts(), { quest: 'q1', todo: 'w1', flow: 'nope', status: 'x' })).error, /no process "nope"/);
        assert.match(JSON.parse(await setFlowStatusImpl(liveTodoFlowPorts(), { quest: 'q1', todo: 'w1', flow: 'todo_main', status: 'x' })).error, /has no valid flow facet/);
        // The user (a panel) may: through the service with actor `user` (TFL-6 refuses it as an agent first).
        const asUser = setFlowStatus(liveTodoFlowPorts(), { quest: 'q2', todo: 'x1', flow: 'negotiation', status: 'drafted' }, 'user');
        assert.equal(asUser.by, 'user');
        assert.deepEqual((todoOf('q2', 'x1').processes[0] as Json).history.map((h: Json) => h.by), ['user']);
    });

    test('TFL-5: a write through a pointer writes the record', async () => {
        const pointerBefore = fs.readFileSync(path.join(AI, 'quests', 'q1', 'todos.q1.todo.yaml'), 'utf8').match(/- id: x1\n {4}ref: q2\/x1\n/);
        assert.ok(pointerBefore);
        raised.length = 0;
        const out = JSON.parse(await setFlowStatusImpl(liveTodoFlowPorts(), { quest: 'q1', todo: 'x1', flow: 'negotiation', status: 'sent' }));
        assert.deepEqual([out.ok, out.quest, out.todo, out.pointer, out.from, out.to], [true, 'q2', 'x1', 'q1/x1', 'drafted', 'sent']);
        const record = todoOf('q2', 'x1');
        assert.deepEqual([record.status, record.processes[0].status], ['in-progress', 'sent']);
        assert.match(fs.readFileSync(path.join(AI, 'quests', 'q1', 'todos.q1.todo.yaml'), 'utf8'), /- id: x1\n {4}ref: q2\/x1\n/, 'the pointer stays as it is');
        assert.deepEqual(out.events.map((e: Json) => e.instructions), ['Sent.']);
        assert.deepEqual(raised, ['q2/x1 flow: Sent.'], 'the record\'s on_event, raised by the todo writer');
    });

    test('TFL-6: the on_event items with their filters, and a reopen', async () => {
        raised.length = 0;
        const refused = JSON.parse(await setFlowStatusImpl(liveTodoFlowPorts(), { quest: 'q1', todo: 'w1', flow: 'negotiation', status: 'refused', note: 'They said no.' }));
        assert.deepEqual([refused.to, refused.end], ['refused', true]);
        // `todo_main` is still open: the core status stays in-progress.
        assert.deepEqual([refused.coreStatus, refused.coreStatusChanged], ['in-progress', false]);
        assert.deepEqual(refused.events.map((e: Json) => e.instructions), ['Replan the export.'], 'flow negotiation to refused; not tracking, not from refused');
        assert.deepEqual(raised, ['q1/w1 flow: Replan the export.']);
        raised.length = 0;
        const reopened = JSON.parse(await setFlowStatusImpl(liveTodoFlowPorts(), { quest: 'q1', todo: 'w1', flow: 'negotiation', status: 'drafted' }));
        assert.deepEqual([reopened.reopen, reopened.from, reopened.to, reopened.coreStatus], [true, 'refused', 'drafted', 'in-progress']);
        assert.deepEqual(reopened.events.map((e: Json) => e.instructions), ['Reopened.']);
        assert.deepEqual(raised, ['q1/w1 flow: Reopened.']);
        // With the process with prompts ended too, the last one to end wins.
        const entries = todoOf('q1', 'w1').processes.map((p: Json) => (p.process === 'todo_main' ? { ...p, position: { levels: [{ ...p.position.levels[0], completed: true }] } } : p));
        updateTodoFromJson('q1', 'w1', { processes: entries });
        await setFlowStatusImpl(liveTodoFlowPorts(), { quest: 'q1', todo: 'w1', flow: 'negotiation', status: 'sent' });
        const ended = JSON.parse(await setFlowStatusImpl(liveTodoFlowPorts(), { quest: 'q1', todo: 'w1', flow: 'negotiation', status: 'refused' }));
        assert.deepEqual([ended.coreStatus, ended.coreStatusChanged], ['cancelled', true]);
        assert.equal(todoOf('q1', 'w1').status, 'cancelled');
        assert.match(todoOf('q1', 'w1').notes, /negotiation: sent → refused \(agent\): They said no\./);
    });
});
