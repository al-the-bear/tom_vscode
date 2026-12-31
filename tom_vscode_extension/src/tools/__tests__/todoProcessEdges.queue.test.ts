/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The edge cases of todo processes (release_cycles 02b_rcy1d) through the real store, queue and todo writers under the
 * vscode stub.
 *
 *   EQ-1 positionUnknown: a step the changed definition no longer has is shown as it is and reported; Proceed and the
 *        view's moves refuse it, nothing queued; tomAi_setProcessState moves it to a step the definition has
 *   EQ-2 flowDefinitionMissing: a todo process whose definition is gone is read by the tools and the view, refused by
 *        every write (tomAi_setProcessState, tomAi_resetProcess, the view's moves); the PROCESS view's list names it,
 *        and a state-only process's status the facet no longer has (flowStatusUnknown)
 *   EQ-3 a todo archived with a process in progress: the entry kept in the -archived file, its Proceed prompt and
 *        marker removed from the queue, a Q and A journal entry
 *   EQ-4 a todo deleted (moved to -deleted) with a process in progress: the same; a todo whose process is finished
 *        changes nothing
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261209_02b_rcy1d_edges-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const QDIR = path.join(WS, '_ai', 'quests', QUEST);
const TODOS = path.join(QDIR, `todos.${QUEST}.todo.yaml`);

function put(rel: string, text: string): void {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
fs.mkdirSync(path.join(SANDBOX, '.tom'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_root.yaml'), 'root: true\n');
put(`_ai/quests/${QUEST}/overview.${QUEST}.md`, '# Q1\n');
put('_ai/processes/flow/flow.process.yaml', [
    'id: flow', 'name: Flow', 'phases:', '  - id: p1', '    steps:',
    '      - id: plan', '        name: Plan', '        prompt: Plan.',
    '      - id: build', '        name: Build', '        prompt: Build.', '',
].join('\n'));
put('_ai/processes/flow/flow.md', '# Flow\n');
put('_ai/processes/tracking/tracking.flow.yaml', [
    'id: tracking', 'statuses:', '  - { id: filed, label: Filed }', '  - { id: delivered, label: Delivered, end: true }',
    'start: filed', 'transitions:', '  - { from: filed, to: delivered, by: [tool] }', 'endMapping: { delivered: completed }', '',
].join('\n'));
put('.tom/tom_vscode_extension.json', '{}\n');
const pos = (process: string, step: string, completed = false): object => ({ levels: [{ process, phase: 'p1', step, ...(completed ? { completed: true } : {}) }] });
put(`_ai/quests/${QUEST}/todos.${QUEST}.todo.yaml`, YAML.stringify({ todos: [
    { id: 'tu', title: 'Unknown step', description: 'u', status: 'in-progress', processes: [{ process: 'flow', run: 'lane1', position: pos('flow', 'removed-step') }] },
    { id: 'tg', title: 'Gone process', description: 'g', status: 'in-progress', processes: [{ process: 'gone', run: 'lane2', position: pos('gone', 'x') }] },
    { id: 'ts', title: 'Unknown status', description: 's', status: 'in-progress', processes: [{ process: 'tracking', status: 'shipped' }] },
    { id: 'ta', title: 'To archive', description: 'a', status: 'in-progress', processes: [{ process: 'flow', run: 'lane3', position: pos('flow', 'plan') }] },
    { id: 'td', title: 'To delete', description: 'd', status: 'in-progress', processes: [{ process: 'flow', run: 'lane4', position: pos('flow', 'plan') }] },
    { id: 'tf', title: 'Finished', description: 'f', status: 'in-progress', processes: [{ process: 'flow', run: 'lane5', position: pos('flow', 'build', true) }] },
] }));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { ProcessStateStore } from '../../managers/processStateStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager } from '../../managers/promptQueueManager.js';
import { readAllTodos, todoFileFormOf } from '../../managers/questTodoManager.js';
import { readTodoProcess } from '../../managers/todoProcessPositions.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { confirmProcessAction, installProcessMoveMarkers } from '../../services/processActionService.js';
import { installTodoProcessRetire } from '../../services/todoProcessRetire.js';
import { archiveTodos, deleteTodos, setTodoRetiredHook } from '../../utils/todoFileWrites.js';
import { ALL_TODO_FILES } from '../../utils/todoArchiveNames.js';
import { GET_PROCESS_STATE_TOOL, RESET_PROCESS_TOOL, SET_PROCESS_STATE_TOOL } from '../quest-process-tools.js';
import { decisionEntriesText } from './_qaJournal.js';

const subscriptions: Array<{ dispose(): void }> = [];
(function start(): void {
    const storage = path.join(SANDBOX, 'storage');
    fs.mkdirSync(storage, { recursive: true });
    const memento = (): unknown => {
        const values = new Map<string, unknown>();
        return { get: (k: string, d?: unknown) => values.has(k) ? values.get(k) : d, update: async (k: string, v: unknown) => { values.set(k, v); }, keys: () => [...values.keys()], setKeysForSync: () => undefined };
    };
    const context = {
        subscriptions, extensionPath: EXT_ROOT, extensionUri: { fsPath: EXT_ROOT, scheme: 'file' },
        globalStorageUri: { fsPath: storage, scheme: 'file' }, storageUri: { fsPath: storage, scheme: 'file' }, logUri: { fsPath: storage, scheme: 'file' },
        globalStoragePath: storage, storagePath: storage, logPath: storage, globalState: memento(), workspaceState: memento(),
        asAbsolutePath: (rel: string) => path.join(EXT_ROOT, rel),
    } as never;
    setExtensionPath(EXT_ROOT);
    TomAiConfiguration.init(context);
    ChatVariablesStore.init(context);
    ProcessStateStore.init(context);
    TimerEngine.init(context);
    PromptQueueManager.init(context);
    installProcessMoveMarkers();
    installTodoProcessRetire();
})();
after(() => {
    setTodoRetiredHook(undefined);
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const store = (): ProcessStateStore => ProcessStateStore.instance!;
const queue = (): PromptQueueManager => PromptQueueManager.instance;
const call = async (tool: { execute: (input: never) => Promise<string> }, input: object): Promise<Json> => JSON.parse(await tool.execute(input as never));
const key = (todoId: string, process = 'flow') => ({ quest: QUEST, todoId, process });
const journal = (): string => decisionEntriesText(QDIR, QUEST);
const allTodos = (): Json[] => readAllTodos(QUEST, ALL_TODO_FILES).map(todoFileFormOf) as unknown as Json[];

describe('the edge cases of todo processes', () => {
    test('setup', async () => {
        await ProcessStateStore.ready;
        queue().autoSendEnabled = false;
        for (const r of ['lane1', 'lane2', 'lane3', 'lane4', 'lane5']) { queue().setRunQueueSettings(r, { autoSend: false }); }
    });

    test('EQ-1: positionUnknown', async () => {
        assert.equal(store().selectTodoProcess(key('tu')).ok, true);
        assert.equal(store().entryProblem?.code, 'positionUnknown');
        assert.equal(store().state.step, 'removed-step', 'shown as it is, not repaired');
        assert.deepEqual(store().moves(), []);
        const proceed = await confirmProcessAction('proceed', undefined, '');
        assert.equal(proceed.ok, false);
        assert.match(!proceed.ok ? proceed.error : '', /^positionUnknown: the step "removed-step" no longer exists in flow › p1/);
        assert.equal(queue().items.length, 0, 'nothing queued');
        assert.match(String((store().move('skip', undefined, 'user') as { error?: string }).error), /^positionUnknown/);
        const read = await call(GET_PROCESS_STATE_TOOL, { todoId: 'tu' });
        assert.deepEqual([read.ok, read.state.step], [true, 'removed-step'], 'read by the tools');
        const set = await call(SET_PROCESS_STATE_TOOL, { todoId: 'tu', phase: 'p1', step: 'build' });
        assert.equal(set.ok, true, JSON.stringify(set));
        assert.equal(readTodoProcess(key('tu'))!.levels[0].step, 'build');
        store().reload();
        assert.equal(store().entryProblem, undefined, 'a step the definition has: sound again');
    });

    test('EQ-2: flowDefinitionMissing is read-only; the view lists the problems', async () => {
        const before = fs.readFileSync(TODOS, 'utf8');
        assert.equal(store().selectTodoProcess(key('tg', 'gone')).ok, true);
        assert.equal(store().entryProblem?.code, 'flowDefinitionMissing');
        const read = await call(GET_PROCESS_STATE_TOOL, { todoId: 'tg' });
        assert.deepEqual([read.ok, read.process, read.state.step], [true, 'gone', 'x'], 'read');
        assert.match((await call(SET_PROCESS_STATE_TOOL, { todoId: 'tg', step: 'y' })).error, /^flowDefinitionMissing/);
        assert.match((await call(RESET_PROCESS_TOOL, { todoId: 'tg', mode: 'process' })).error, /^flowDefinitionMissing/);
        assert.match(String((store().move('skip', undefined, 'user') as { error?: string }).error), /^flowDefinitionMissing/);
        assert.match(String((store().apply({ step: 'y' }, 'user') as { error?: string }).error), /^flowDefinitionMissing/);
        assert.equal(fs.readFileSync(TODOS, 'utf8'), before, 'nothing written');
        const problems = store().todoProcessProblems().map((p) => [p.todoId, p.code]);
        assert.deepEqual(problems, [['tg', 'flowDefinitionMissing'], ['ts', 'flowStatusUnknown']], 'the PROCESS view\'s list');
        const view = fs.readFileSync(path.join(EXT_ROOT, 'media', 'processPanel', 'main.js'), 'utf8');
        assert.match(view, /function problemList\(c\)/);
        assert.match(fs.readFileSync(path.join(EXT_ROOT, 'src', 'handlers', 'processPanel-handler.ts'), 'utf8'), /problems: store\.todoProcessProblems\(\),/);
    });

    test('EQ-3: a todo archived with a process in progress', async () => {
        assert.equal(store().selectTodoProcess(key('ta')).ok, true);
        assert.equal((await confirmProcessAction('proceed', undefined, '')).ok, true);
        assert.deepEqual(queue().items.map((i) => i.processRun?.todoId), ['ta', 'ta'], 'its prompt and its marker');
        const r = archiveTodos(TODOS, ['ta'], { anyStatus: true });
        assert.deepEqual(r.moved, ['ta']);
        assert.equal(queue().items.length, 0, 'its queue items removed');
        const archived = allTodos().find((t) => t.id === 'ta')!;
        assert.match(String(archived._sourceFile), /todos-archived/);
        assert.equal(archived.processes[0].position.levels[0].step, 'plan', 'its entry kept as it was');
        assert.match(journal(), /Process ended: todo ta archived[\s\S]*Process ended:\*\* flow at p1 › plan, lane lane3[\s\S]*Queue items removed:\*\* \S+, \S+/);
    });

    test('EQ-4: a todo deleted with a process in progress; a finished one changes nothing', async () => {
        assert.equal(store().selectTodoProcess(key('td')).ok, true);
        assert.equal((await confirmProcessAction('proceed', undefined, '')).ok, true);
        assert.equal(queue().items.length, 2);
        const r = deleteTodos(TODOS, ['td']);
        assert.deepEqual(r.moved, ['td']);
        assert.equal(queue().items.length, 0);
        const deleted = allTodos().find((t) => t.id === 'td')!;
        assert.match(String(deleted._sourceFile), /todos-deleted/);
        assert.equal(deleted.processes[0].run, 'lane4', 'kept');
        assert.match(journal(), /Process ended: todo td deleted \(moved to the -deleted file\)/);
        const entries = journal().split('## ').length;
        deleteTodos(TODOS, ['tf']);
        assert.equal(journal().split('## ').length, entries, 'a finished process: no journal entry');
    });
});
