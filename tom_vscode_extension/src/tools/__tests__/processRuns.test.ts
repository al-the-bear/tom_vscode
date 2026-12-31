/**
 * Runs: several process positions in one quest (vscimpb29, src/utils/processRuns.ts), through the real store,
 * the process tools and Proceed with its process-move marker.
 *
 *   RN-1 the names: a run name's rules, `default` reserved; the state file of a run and the run of a file name
 *   RN-2 the repository: the quest's own file is `default` (also without a file); a run is
 *        `config/process-state.<quest>.<run>.yaml`, listed the last changed first; deleting `default` is refused
 *   RN-3 the store: two runs of different processes move independently; each writes only its own file; selecting a
 *        run makes the state, the moves and the `run` chat variable its own; the window's run is kept per quest;
 *        deleting runs (`default` refused, an unknown one refuses all), a deleted current run leaves `default`
 *   RN-4 the tools: tomAi_createProcessRun, tomAi_listProcessRuns, tomAi_selectProcessRun, tomAi_deleteProcessRuns;
 *        `run` on tomAi_getProcessState / tomAi_setProcessState reads / moves a run without selecting it; an
 *        unknown run is refused
 *   RN-5 Proceed in a run: its items carry the run; another run's Proceed is not held up by them; when the queue
 *        reaches the marker, it moves the run it was queued for — also while the window works on another run
 *   RN-6 a queued position keeps its level and run in the entry file (parseProcessRun)
 *   RN-7 the PROCESS view's run messages (processPanel-handler liveRunStore + processRunActions): + creates and
 *        selects a run (the name checked against the rules and the runs there are, a process or none), a click
 *        selects one, trash offers the runs but `default` and deletes the chosen ones after the confirmation (a
 *        deleted current run leaves the window on `default`); the list is the last changed first, the current marked
 *   RN-8 each run's own chat variables (vscimpb43): two runs keep different values of one custom variable, each in
 *        its own file (`default`: the window file, another run `<workspace>.<host>.<run>.chatvariable.yaml`);
 *        selecting a run restores its values (also in the template values); a queued Proceed of a run reads its
 *        run's set while it is sent; withRun of the process store and the tools' `run` read and write a named
 *        run's set (an unknown run refused); the built-ins stay one per window; deleting a run removes its file
 *   RN-9 the run's sessions (vscimpb44): a Proceed in two runs of one process queues its prompt in two sessions,
 *        `<session>@<run>` (and `default` keeps the plain name), each created; a based-on session the process names
 *        belongs to the run too; the `session` variable says it; an item queued while a run's Proceed runs takes the
 *        run's session, `chat` stays shared; deleting the runs keeps their sessions (named) or deletes them on ask
 *   RN-13 a new run has its default session at once (vscimpb151): createRun (the PROCESS view's +, the tool
 *        tomAi_createProcessRun) calls the run-created hook, which the extension wires to ensureRunDefaultSession:
 *        `default@<run>` based on `default@default`; a failing hook leaves the run standing
 *   RN-11 two runs of ONE process (vscimpb48): each moved on its own — by the tools (`run`) and in the store as the
 *        PROCESS view moves the selected run (Proceed / apply) — each into its own state file, the other unchanged
 *   RN-10 every queue item carries its run (vscimpb45): the window's run by default, a run named, the run of the
 *        Proceed it is queued from when none is named — a named run is honoured (queuerun1): another run than the
 *        Proceed's drops its position, the Proceed's own keeps it; written to and read from the queue file; a named
 *        session becomes the run's; tomAi_addQueueItem takes `run` (an unknown one refused) and tomAi_listQueue
 *        shows it
 *   RN-16 (queuerun1) tomAi_addQueueItem from inside a Proceed of run A: `run: B` queues a prompt, a control item, a
 *        GROUP item, a TODO item and a process item in B, its session `<name>@B`, none of them carrying A's position;
 *        without `run` they stay in A; tomAi_updateQueueItem `run` moves a staged or pending item to another run (its
 *        session renamed to it), refuses an unknown run, a sending item and an item of a Proceed run
 *   RN-12 `default` runs no process (vscimpb122): starting one there is refused (the store, tomAi_setProcessState,
 *        a subprocess or branch start), clearing it is not; a window on `default` whose process the migration moved
 *        (`movedTo`) works on that run after a reload — once
 *   RN-14 deleting a release lane (`rel-<product>-<major>_<minor>_<patch>`, 08_cex8) removes that release's names from
 *        the notification store; another release's names and names of no release stay
 *   RN-15 deleting a lane the queue keeps alive (its queue settings, its sent items): with unfinished items it is
 *        refused (`laneHasItems`, nothing deleted); once they are finished, the lane, its finished items and its queue
 *        settings go, and it is no lane any more (it does not come back from the queue); a lane with only settings goes
 *        too
 */

/* eslint-disable @typescript-eslint/naming-convention -- YAML keys */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'process-runs-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const QDIR = path.join(WS, '_ai', 'quests', QUEST);

function put(rel: string, text: string): void {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
put(`_ai/quests/${QUEST}/overview.${QUEST}.md`, '# Quest Overview: Q1\n');
for (const id of ['main', 'change']) {
    put(`_ai/processes/${id}/${id}.process.yaml`, [
        `id: ${id}`, `name: ${id}`, 'phases:', '  - id: p1', '    steps:',
        '      - id: plan', '        name: Plan', '      - id: build', '        name: Build',
        '    gate:', '      id: g1', '',
    ].join('\n'));
    put(`_ai/processes/${id}/${id}.md`, `# ${id}\n`);
}
// A process that names its sessions: `work`, and `review` based on `work` (vscimpb44).
put('_ai/processes/sess/sess.process.yaml', [
    'id: sess', 'name: sess', 'session: work', 'phases:', '  - id: p1', '    steps:',
    '      - id: plan', '        name: Plan', '      - id: check', '        name: Check',
    '        session:', '          name: review', '          basedOn: work', '          mode: per-prompt',
    '    gate:', '      id: g1', '',
].join('\n'));
put('_ai/processes/sess/sess.md', '# sess\n');
// A process the queue runs on a todo (a process item, RN-16).
put('_ai/processes/todo_run/todo_run.process.yaml', [
    'id: todo_run', 'name: todo_run', 'categories: [todo-execution]', 'input: {kind: todo}', 'phases:', '  - id: a', '    steps:',
    '      - id: s1', '        name: One', '        prompt: Do it.', '',
].join('\n'));
put('_ai/processes/todo_run/todo_run.md', '# todo_run\n');
put('.tom/tom_vscode_extension.json', '{}\n');
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

import { installVscodeStub } from './_vscode-stub.js';
import { laneState, seedLegacyDefault } from './_processTestRun.js';
import { withTiming } from './_timing.js';
import { NotificationStore, setNotificationStore } from '../../services/notificationStore.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { ProcessStateStore } from '../../managers/processStateStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { confirmProcessAction, installProcessMoveMarkers } from '../../services/processActionService.js';
import { parseProcessRun, runInProcessPosition } from '../../services/processRunContext.js';
import { CHATVAR_READ_TOOL, CHATVAR_WRITE_TOOL } from '../tool-executors.js';
import { ADD_TO_PROMPT_QUEUE_TOOL, QUEUE_LIST_TOOL, QUEUE_UPDATE_ITEM_TOOL } from '../chat-enhancement-tools.js';
import { handleRunMessage, type RunUiPort } from '../../services/processRunActions.js';
import { liveRunStore } from '../../handlers/processPanel-handler.js';
import { ensureRunDefaultSession, readSession } from '../../services/agentSdkSessionStore.js';
import { EMPTY_PROCESS_STATE } from '../../utils/processDefinition.js';
import { DEFAULT_RUN, isStandardRun, runNameError } from '../../utils/processRuns.js';
import { processStateFile, runOfStateFile, runStateFileName } from '../../utils/legacyProcessStateFiles.js';
import { createProcessTodo, lanesOfTodoProcesses, listTodoProcesses } from '../../managers/todoProcessPositions.js';
import { createTodoFromJson } from '../../managers/questTodoManager.js';
import { START_PROCESS_TOOL } from '../process-start-tools.js';
import {
    CREATE_PROCESS_RUN_TOOL, DELETE_PROCESS_RUNS_TOOL, GET_PROCESS_STATE_TOOL, LIST_PROCESS_RUNS_TOOL,
    RESET_PROCESS_TOOL, SET_PROCESS_STATE_TOOL,
} from '../quest-process-tools.js';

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
})();
after(() => {
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const queue = (): PromptQueueManager => PromptQueueManager.instance;
const store = (): ProcessStateStore => ProcessStateStore.instance!;
const call = async (tool: { execute: (input: never) => Promise<string> }, input: object = {}): Promise<Json> => JSON.parse(await tool.execute(input as never));
const fileOf = (run: string): string => processStateFile(QDIR, QUEST, run);
/** The todo processes of lane `run`. */
const todosIn = (run: string) => listTodoProcesses(QUEST).filter((t) => t.run === run);
/** Clear lane `run`'s shown process (its todo carries it no more): the lane may be deleted then. */
/** A todo `id` of the quest, with process `process` started on it in lane `run` (tomAi_startProcess). */
async function startOn(id: string, process: string, run: string): Promise<Json> {
    createTodoFromJson(QUEST, { id, title: id, description: id, status: 'in-progress', priority: 'medium' } as never);
    const r = await call(START_PROCESS_TOOL, { todoId: id, process, run });
    assert.equal(r.ok, true, JSON.stringify(r));
    return r;
}
const clearLane = (run: string): void => { assert.equal((store().withRun(run, () => store().apply({ process: '' }, 'user')) as { ok: boolean }).ok, true); };
const stepIn = (run: string): string => laneState(QUEST, run).step;
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
function clean(): void {
    for (const i of [...queue().items]) { queue().remove(i.id); }
    // The quest's todos go, and every process on them: the lanes are free to delete.
    fs.mkdirSync(QDIR, { recursive: true });
    fs.writeFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), 'todos: []\n');
    store().reload();
    store().selectRun(DEFAULT_RUN);
    for (const r of store().runs()) { if (!isStandardRun(r.run)) { assert.equal(store().deleteRuns([r.run]).ok, true, r.run); } }
    // `default` refuses a process now (vscimpb122); these tests compare a run with a `default` that still shows
    // one from before the migration: a todo carrying it with no lane of its own.
    seedLegacyDefault(store(), WS, QUEST, { process: 'main', phase: 'p1', step: 'plan' });
    assert.equal(store().state.step, 'plan');
}

describe('process runs', () => {
    test('setup', async () => {
        await ProcessStateStore.ready;
        queue().autoSendEnabled = false;
        assert.equal(store().activeQuest, QUEST);
        assert.equal(store().currentRun, DEFAULT_RUN);
    });

    test('RN-1: names, and the old state files the migration reads', () => {
        assert.equal(runNameError('chg-12_a'), null);
        for (const bad of ['', 'default', 'a.b', '-x', 'a b', 'a/b', 'x'.repeat(65)]) { assert.ok(runNameError(bad), bad); }
        assert.equal(runStateFileName('q1'), 'process-state.q1.yaml');
        assert.equal(runStateFileName('q1', 'chg1'), 'process-state.q1.chg1.yaml');
        assert.equal(runOfStateFile('q1', 'process-state.q1.yaml'), DEFAULT_RUN);
        assert.equal(runOfStateFile('q1', 'process-state.q1.chg1.yaml'), 'chg1');
        for (const other of ['process-state.q2.yaml', 'process-state.q1.a.b.yaml', 'process-state.q1.default.yaml', 'overview.q1.md']) {
            assert.equal(runOfStateFile('q1', other), null, other);
        }
    });

    test('RN-2: the lanes come from the todos', () => {
        clean();
        const level = (step: string) => [{ ...EMPTY_PROCESS_STATE, process: 'main', phase: 'p1', step }];
        const a1 = createProcessTodo(QUEST, { process: 'main', lane: 'a1', levels: level('plan'), now: new Date(), at: '2026-12-09T10:00:00+01:00' });
        createProcessTodo(QUEST, { process: 'main', lane: 'b2', levels: level('build'), now: new Date(), at: '2026-12-09T11:00:00+01:00' });
        assert.match(a1.todoId, /^proc\d+_[a-zäñößü]{4}-a1$/, 'proc<n>_<date code>-<lane>');
        assert.deepEqual(listTodoProcesses(QUEST).map((r) => r.run), ['b2', 'a1', DEFAULT_RUN], 'the last moved first');
        assert.deepEqual(lanesOfTodoProcesses(QUEST).sort(), ['a1', 'b2', DEFAULT_RUN]);
        store().reload();
        assert.deepEqual(store().runs().map((r) => r.run), ['b2', 'a1', DEFAULT_RUN, 'planning', 'quest-keeper', 'quest-master'], 'the standard lanes too, never moved last');
        assert.equal(laneState(QUEST, 'b2').step, 'build');
        const refused = store().deleteRuns(['a1']);
        assert.match(!refused.ok ? refused.error : '', /"a1" is the lane of proc\d+_\S+ \(main\), in progress: reset or finish that process first; nothing was deleted/);
        // No state file was written: the position is the todo's.
        assert.equal(fs.existsSync(fileOf('a1')), false);
        clean();
    });

    test('RN-3: two runs in the store', () => {
        clean();
        const made = store().createRun('chg1', 'change', 'user', false);
        assert.equal(made.ok, true, JSON.stringify(made));
        assert.equal(store().currentRun, DEFAULT_RUN, 'not selected');
        assert.equal(stepIn('chg1'), 'plan', 'at the first position of its process');
        // Moving the window's run leaves the other alone, and the other way round.
        assert.equal(store().apply({ step: 'build' }, 'user').ok, true);
        assert.equal(stepIn('chg1'), 'plan');
        const other = store().withRun('chg1', () => store().apply({ step: 'build' }, 'user'));
        assert.equal(other.ok, true);
        assert.equal(stepIn('chg1'), 'build');
        assert.equal(store().state.process, 'main', 'the window\'s run is back');
        assert.equal(store().apply({ step: 'plan' }, 'user').ok, true);
        assert.equal(stepIn('chg1'), 'build', 'still its own');
        assert.notEqual(todosIn('chg1')[0].todoId, todosIn(DEFAULT_RUN)[0].todoId, 'each lane\'s process on its own todo');
        assert.equal(laneState(QUEST, DEFAULT_RUN).step, 'plan');
        // Selecting a run.
        assert.equal(store().selectRun('chg1').ok, true);
        assert.deepEqual([store().currentRun, store().state.process, store().state.step], ['chg1', 'change', 'build']);
        assert.equal(store().variables().run, 'chg1');
        assert.equal(store().variables().process, 'change');
        store().reload();
        assert.equal(store().currentRun, 'chg1', 'kept for the window and quest');
        assert.equal(store().selectRun('nope').ok, false);
        assert.deepEqual(store().runs().map((r) => [r.run, r.process, r.current]).sort(), [['chg1', 'change', true], [DEFAULT_RUN, 'main', false], ['planning', '', false], ['quest-keeper', '', false], ['quest-master', '', false]]);
        // Deleting.
        assert.equal(store().deleteRuns([DEFAULT_RUN]).ok, false);
        // The standard runs are never deleted (02_cex1).
        const standard = store().deleteRuns(['quest-keeper']);
        assert.equal(standard.ok, false);
        assert.match(!standard.ok ? standard.error : '', /"quest-keeper" is a standard run and cannot be deleted/);
        assert.equal(store().deleteRuns(['chg1', 'nope']).ok, false, 'an unknown one refuses all');
        assert.equal(store().deleteRuns(['chg1']).ok, false, 'a lane a todo\'s process names');
        clearLane('chg1');
        assert.equal(store().deleteRuns(['chg1']).ok, true);
        assert.equal(store().currentRun, DEFAULT_RUN, 'back on default');
        assert.equal(lanesOfTodoProcesses(QUEST).includes('chg1'), false);
        assert.equal(store().createRun('default', undefined, 'user').ok, false);
    });

    test('RN-4: the tools take a todo; the lanes', async () => {
        clean();
        // A lane runs no process of its own: it is created alone.
        const made = await withTiming('tomAi_createProcessRun:typical', () => call(CREATE_PROCESS_RUN_TOOL, { run: 'chg2', select: false }));
        // The answer of 05_cex2: where it was created, its settings and its default session.
        assert.deepEqual([made.ok, made.quest, made.run, made.created, made.delivered, made.selected, made.session.name, made.workTypeChosenBy],
            [true, 'q1', 'chg2', true, 'local', false, 'default@chg2', null]);
        assert.deepEqual([(await call(CREATE_PROCESS_RUN_TOOL, { run: 'chg2' })).ok, (await call(CREATE_PROCESS_RUN_TOOL, { run: 'chg2' })).code], [false, 'runTaken'], 'a taken name');
        assert.equal((await call(CREATE_PROCESS_RUN_TOOL, { run: 'chg3', process: 'change' })).code, 'laneOnly');
        assert.equal(store().runs().some((r) => r.run === 'chg3'), false, 'nothing created');
        await startOn('t-chg2', 'change', 'chg2');
        const listed = await withTiming('tomAi_listProcessRuns:typical', () => call(LIST_PROCESS_RUNS_TOOL));
        assert.equal(listed.currentRun, DEFAULT_RUN);
        assert.deepEqual(listed.runs.map((r: Json) => r.run).sort(), ['chg2', DEFAULT_RUN, 'planning', 'quest-keeper', 'quest-master']);
        const lane = listed.runs.find((r: Json) => r.run === 'chg2');
        assert.deepEqual(lane.todos.map((t: Json) => [t.todoId, t.process, t.completed]), [['t-chg2', 'change', false]], 'the todos whose processes run in it');
        assert.deepEqual([lane.queue, lane.shows], [{ staged: 0, pending: 0, sending: 0, error: 0, sent: 0 }, 't-chg2']);
        assert.ok(Array.isArray(lane.sessions) && typeof lane.role === 'string');
        // The tools take the todo; a `run` is a lane.
        const moved = await call(SET_PROCESS_STATE_TOOL, { todoId: 't-chg2', step: 'build' });
        assert.deepEqual([moved.ok, moved.todo, moved.run, moved.state.step], [true, 't-chg2', 'chg2', 'build']);
        assert.equal(store().currentRun, DEFAULT_RUN, 'not selected');
        assert.equal(store().state.step, 'plan', 'the window\'s own stayed');
        const read = await call(GET_PROCESS_STATE_TOOL, { todoId: 't-chg2' });
        assert.deepEqual([read.todo, read.run, read.state.process, read.state.step], ['t-chg2', 'chg2', 'change', 'build']);
        const isLane = await call(GET_PROCESS_STATE_TOOL, { run: 'chg2' });
        assert.deepEqual([isLane.code, isLane.todos.map((t: Json) => t.todoId)], ['runIsLane', ['t-chg2']]);
        assert.equal((await call(SET_PROCESS_STATE_TOOL, { run: 'chg2', step: 'build' })).code, 'runIsLane');
        assert.equal((await call(GET_PROCESS_STATE_TOOL, { todoId: 'nope' })).code, 'unknownTodo');
        // Two todos with a process in progress (default's and t-chg2): the todo must be named.
        const required = await call(GET_PROCESS_STATE_TOOL, {});
        assert.equal(required.code, 'todoRequired');
        assert.deepEqual(required.todos.map((t: Json) => t.todoId).sort(), [todosIn(DEFAULT_RUN)[0].todoId, 't-chg2'].sort());
        // Deleting a lane a process in progress runs in: refused, naming the todo.
        assert.equal((await call(DELETE_PROCESS_RUNS_TOOL, { runs: ['default'] })).ok, false);
        assert.equal((await call(DELETE_PROCESS_RUNS_TOOL, { runs: ['planning', 'chg2'] })).ok, false, 'a standard run refuses the whole call');
        const inUse = await call(DELETE_PROCESS_RUNS_TOOL, { runs: ['chg2'] });
        assert.deepEqual([inUse.ok, inUse.code, inUse.todos], [false, 'laneInUse', ['t-chg2']]);
        const reset = await call(RESET_PROCESS_TOOL, { todoId: 't-chg2', mode: 'run' });
        assert.deepEqual([reset.ok, reset.todo, reset.run], [true, 't-chg2', 'chg2'], JSON.stringify(reset));
        const deleted = await withTiming('tomAi_deleteProcessRuns:typical', () => call(DELETE_PROCESS_RUNS_TOOL, { runs: ['chg2'] }));
        assert.deepEqual([deleted.ok, deleted.deleted, deleted.currentRun], [true, ['chg2'], DEFAULT_RUN]);
    });

    test('RN-5: Proceed in a run', async () => {
        clean();
        assert.equal(store().createRun('chg4', 'change', 'user').ok, true);
        assert.equal(store().currentRun, 'chg4');
        const proceed = await confirmProcessAction('proceed', undefined, '');
        assert.equal(proceed.ok, true, JSON.stringify(proceed));
        const [prompt, marker] = queue().items;
        assert.equal(prompt.processRun?.run, 'chg4');
        assert.equal(marker.processRun?.run, 'chg4');
        assert.equal(queue().stepRunProgress(QUEST, 0, 'chg4')?.left, 1);
        // The window goes back to default: its Proceed is not held up by chg4's step.
        assert.equal(store().selectRun(DEFAULT_RUN).ok, true);
        assert.equal(queue().stepRunProgress(QUEST, 0, DEFAULT_RUN), undefined);
        // The queue reaches chg4's marker: chg4 moves, default stays.
        (queue().getById(prompt.id) as QueuedPrompt).status = 'sent';
        await queue().sendNext();
        await wait(50);
        assert.equal(queue().getById(marker.id)?.status, 'sent');
        assert.equal(stepIn('chg4'), 'build', 'the run it was queued for moved');
        assert.equal(store().state.step, 'plan', 'the window\'s run did not');
        assert.equal(store().currentRun, DEFAULT_RUN);
        for (const i of [...queue().items]) { queue().remove(i.id); }
    });

    test('RN-6: the queued position keeps its level and run', () => {
        const run = parseProcessRun({ quest: QUEST, state: { process: 'main', phase: 'p1', step: 'plan' }, proceedId: 'proceed-x', level: 1, run: 'chg9' });
        assert.deepEqual([run?.level, run?.run, run?.proceedId], [1, 'chg9', 'proceed-x']);
        const plain = parseProcessRun({ quest: QUEST, state: { process: 'main' }, run: 'default' });
        assert.deepEqual([plain?.level, plain?.run], [undefined, undefined], 'default is no run of its own');
        const onTodo = parseProcessRun({ quest: QUEST, todoId: 't1', process: 'main', owner: 'tom_core', state: { process: 'main' }, run: 'chg9' });
        assert.deepEqual([onTodo?.todoId, onTodo?.process, onTodo?.owner], ['t1', 'main', 'tom_core'], 'the todo process it belongs to');
    });

    test('RN-7: the PROCESS view\'s run messages', async () => {
        clean();
        const asked: Json[] = [];
        let answer: { name?: string; runs?: string[]; confirm?: boolean } = {};
        let validate: ((v: string) => string | undefined) | undefined;
        const ui: RunUiPort = {
            inputRunName: async (v) => { validate = v; return answer.name; },
            pickRuns: async (items) => { asked.push({ runs: items.map((i) => i.run) }); return answer.runs; },
            confirm: async (message) => { asked.push({ confirm: message }); return answer.confirm === true; },
        };
        const live = liveRunStore(store());
        // +: a name; the lane is created and selected (it runs no process: one starts on a todo).
        answer = { name: 'chg7' };
        assert.deepEqual(await handleRunMessage({ type: 'createRun' }, live, ui), { handled: true, result: { ok: true } });
        assert.equal(asked.length, 0, 'only the name is asked');
        assert.equal(store().currentRun, 'chg7');
        assert.equal(store().state.process, '');
        await startOn('t-chg7', 'change', 'chg7');
        store().reload();
        assert.equal(store().state.process, 'change', 'the lane shows the todo\'s process');
        answer = { name: 'chg8' };
        assert.deepEqual((await handleRunMessage({ type: 'createRun' }, live, ui)), { handled: true, result: { ok: true } });
        asked.length = 0;
        assert.equal(validate!('default'), '"default" is a standard run: every quest has it already');
        assert.equal(validate!('chg7'), 'The quest has a run "chg7" already.');
        assert.match(validate!('bad name') ?? '', /no run name/);
        assert.equal(validate!('chg8'), undefined);
        assert.equal(store().state.process, '', 'no process yet');
        answer = { name: undefined };
        assert.deepEqual(await handleRunMessage({ type: 'createRun' }, live, ui), { handled: true, result: undefined });
        asked.length = 0;
        assert.deepEqual(store().runs().map((r) => r.run).sort(), ['chg7', 'chg8', 'default', 'planning', 'quest-keeper', 'quest-master']);
        assert.equal(store().runs().find((r) => r.current)?.run, 'chg8', 'the current one marked');
        // A click selects.
        assert.deepEqual(await handleRunMessage({ type: 'selectRun', run: 'chg7' }, live, ui), { handled: true, result: { ok: true } });
        assert.equal(store().currentRun, 'chg7');
        await wait(15);
        assert.equal(store().apply({ step: 'build' }, 'user').ok, true);
        assert.equal(store().runs()[0].run, 'chg7', 'the last changed first');
        // Trash: the runs but default, then the confirmation.
        answer = { runs: ['chg7', 'chg8'], confirm: false };
        assert.deepEqual(await handleRunMessage({ type: 'deleteRuns' }, live, ui), { handled: true, result: undefined });
        assert.deepEqual(asked.shift(), { runs: ['chg7', 'chg8'] });
        assert.match(asked.shift().confirm, /Delete 2 runs: chg7, chg8\?/);
        assert.equal(store().runs().length, 6, 'not confirmed: nothing deleted');
        clearLane('chg7');
        answer = { runs: ['chg7', 'chg8'], confirm: true };
        assert.deepEqual(await handleRunMessage({ type: 'deleteRuns' }, live, ui), { handled: true, result: { ok: true } });
        assert.deepEqual(store().runs().map((r) => r.run), ['default', 'planning', 'quest-keeper', 'quest-master']);
        assert.equal(store().currentRun, DEFAULT_RUN, 'the deleted current run leaves default');
        assert.deepEqual(await handleRunMessage({ type: 'deleteRuns' }, live, ui), { handled: true, result: { ok: false, error: 'the quest has no run besides its standard runs, which are never deleted' } });
        assert.deepEqual(await handleRunMessage({ type: 'action' }, live, ui), { handled: false });
        clean();
    });

    test('RN-8: each run\'s own chat variables', async () => {
        clean();
        const chat = ChatVariablesStore.instance;
        assert.equal(store().createRun('chv1', 'main', 'user', false).ok, true);
        assert.equal(store().createRun('chv2', 'change', 'user', false).ok, true);
        // One variable, three values: default, chv1, chv2.
        chat.set('design', 'D', 'user');
        assert.equal(store().selectRun('chv1').ok, true);
        assert.equal(chat.activeRun, 'chv1');
        assert.equal(chat.getRaw('design'), '', 'a new run starts with no custom variables');
        chat.set('design', 'A', 'user');
        assert.equal(store().selectRun('chv2').ok, true);
        chat.set('design', 'B', 'user');
        assert.deepEqual(chat.custom, { design: 'B' });
        // Each in its own file.
        const read = (run: string): string => fs.readFileSync(chat.runFilePath(run), 'utf8');
        assert.match(chat.runFilePath('chv1'), /\.chv1\.chatvariable\.yaml$/);
        assert.match(read('chv1'), /design: A/);
        assert.match(read('chv2'), /design: B/);
        assert.match(read(DEFAULT_RUN), /design: D/);
        assert.doesNotMatch(read(DEFAULT_RUN), /design: [AB]/);
        // Selecting a run restores its values; the built-ins are the window's.
        assert.equal(store().selectRun('chv1').ok, true);
        assert.equal(chat.getRaw('design'), 'A');
        assert.equal(chat.toTemplateValues()['custom.design'], 'A');
        assert.equal(chat.quest, QUEST, 'built-ins are one per window');
        assert.equal(store().selectRun(DEFAULT_RUN).ok, true);
        assert.equal(chat.getRaw('design'), 'D');
        // A queued Proceed of a run reads its run's set while it is sent.
        const sentAs = (run?: string): Promise<unknown> => runInProcessPosition({ quest: QUEST, state: store().state, ...(run ? { run } : {}) }, async () => chat.getRaw('design'));
        assert.equal(await sentAs('chv2'), 'B');
        assert.equal(await sentAs(), 'D', 'a default-run Proceed: default');
        assert.equal(chat.getRaw('design'), 'D', 'the window stays on its run');
        // withRun of the process store switches the chat set too.
        assert.deepEqual(store().withRun('chv2', () => ({ value: chat.getRaw('design') })), { value: 'B' });
        // The tools' `run`.
        const w = JSON.parse(await CHATVAR_WRITE_TOOL.execute({ variables: { mode: 'change' }, run: 'chv1' }));
        assert.deepEqual([w.ok, w.run, w.accepted.created], [true, 'chv1', ['mode']]);
        assert.equal(chat.getRaw('mode'), '', 'not in the window\'s run');
        const r = JSON.parse(await CHATVAR_READ_TOOL.execute({ run: 'chv1' }));
        assert.deepEqual([r.run, r.custom], ['chv1', { design: 'A', mode: 'change' }]);
        const one = JSON.parse(await CHATVAR_READ_TOOL.execute({ key: 'design', run: 'chv2' }));
        assert.equal(one.value, 'B');
        assert.match(JSON.parse(await CHATVAR_READ_TOOL.execute({ run: 'nope' })).error, /no run "nope"/);
        assert.equal(JSON.parse(await CHATVAR_READ_TOOL.execute({})).run, DEFAULT_RUN);
        // Deleting a run removes its file.
        const file = chat.runFilePath('chv1');
        assert.ok(fs.existsSync(file));
        clearLane('chv1');
        clearLane('chv2');
        assert.equal(store().deleteRuns(['chv1', 'chv2']).ok, true);
        assert.equal(fs.existsSync(file), false, 'gone with the run');
        assert.equal(fs.existsSync(chat.runFilePath('chv2')), false);
        assert.equal(chat.getRaw('design'), 'D');
        chat.remove('design');
        clean();
    });

    test('RN-9: a run\'s own sessions', async () => {
        clean();
        const sessionsDir = path.join(QDIR, 'history');
        const sessionFile = (name: string): boolean => fs.readdirSync(sessionsDir, { recursive: true }).some((f) => String(f).endsWith(`${name}.session.json`));
        const proceed = async (): Promise<QueuedPrompt> => {
            const r = await confirmProcessAction('proceed', undefined, '');
            assert.equal(r.ok, true, JSON.stringify(r));
            return queue().items.filter((i) => !i.processMove).at(-1)!;
        };
        // The default run refuses the process; one it still holds from before keeps the plain name.
        assert.equal(store().apply({ process: 'sess' }, 'user').ok, false, '`default` runs no process');
        store().apply({ process: '' }, 'user');
        seedLegacyDefault(store(), WS, QUEST, { process: 'sess', phase: 'p1', step: 'plan' });
        assert.equal((await proceed()).session, 'work');
        for (const i of [...queue().items]) { queue().remove(i.id); }
        // Two runs of the same process: two sessions.
        for (const run of ['ss1', 'ss2']) {
            assert.equal(store().createRun(run, 'sess', 'user', true).ok, true);
            assert.equal(store().variables().session, `work@${run}`, 'the session variable says it');
            const item = await proceed();
            assert.equal(item.session, `work@${run}`);
            assert.equal(item.processRun?.run, run);
            assert.ok(sessionFile(`work@${run}`), `work@${run} created`);
            for (const i of [...queue().items]) { queue().remove(i.id); }
        }
        // A based-on session the process names belongs to the run too.
        assert.equal(store().apply({ step: 'check' }, 'user').ok, true);
        const review = await proceed();
        assert.equal(review.session, 'review@ss2');
        const reviewFile = fs.readdirSync(sessionsDir, { recursive: true }).map(String).find((f) => f.endsWith('review@ss2.session.json'))!;
        assert.equal(JSON.parse(fs.readFileSync(path.join(sessionsDir, reviewFile), 'utf8')).basedOn, 'work@ss2');
        // An item queued while the run's Proceed runs takes the run's session; `chat` stays shared.
        const walk = await runInProcessPosition(review.processRun, () => queue().enqueue({ originalText: 'walk', session: 'notes', deferSend: true }));
        assert.equal(walk.session, 'notes@ss2');
        const chatItem = await runInProcessPosition(review.processRun, () => queue().enqueue({ originalText: 'chat', session: 'chat', deferSend: true }));
        assert.equal(chatItem.session, 'chat');
        for (const i of [...queue().items]) { queue().remove(i.id); }
        // Deleting runs: their sessions kept (named), or deleted on ask.
        assert.deepEqual(store().runSessions(['ss1']), ['work@ss1']);
        clearLane('ss1');
        clearLane('ss2');
        const kept = await call(DELETE_PROCESS_RUNS_TOOL, { runs: ['ss1'] });
        assert.deepEqual(kept.sessionsKept, ['work@ss1']);
        assert.ok(sessionFile('work@ss1'), 'kept');
        const gone = await call(DELETE_PROCESS_RUNS_TOOL, { runs: ['ss2'], deleteSessions: true });
        assert.deepEqual([...gone.sessionsDeleted].sort(), ['review@ss2', 'work@ss2']);
        assert.equal(sessionFile('work@ss2'), false);
        assert.equal(sessionFile('review@ss2'), false);
        assert.ok(sessionFile('work'), 'the default run\'s session stays');
        clean();
    });

    test('RN-10: every queue item carries its run', async () => {
        clean();
        const add = (opts: Record<string, unknown> = {}): Promise<QueuedPrompt> => queue().enqueue({ originalText: 'x', deferSend: true, ...opts });
        assert.equal((await add()).run, DEFAULT_RUN, 'the window on default');
        assert.equal(store().createRun('qr1', 'main', 'user', true).ok, true);
        const inRun = await add({ session: 'notes' });
        assert.deepEqual([inRun.run, inRun.session], ['qr1', 'notes@qr1'], 'the window\'s run, and its session');
        assert.equal(queue().stageSessionOf((await add({ session: 'notes', transport: 'anthropic' })).id), 'notes@qr1', 'its live trail: the session it runs in');
        const runDefault = await add({ transport: 'anthropic' });
        assert.equal(queue().stageSessionOf(runDefault.id), 'default@qr1', 'no session of its own: the run\'s queue session');
        assert.equal(queue().stageSessionOf((await add()).id), 'default@qr1', 'no transport named either: anthropic, the run\'s queue session');
        assert.equal((await add({ run: DEFAULT_RUN })).run, DEFAULT_RUN, 'a run named');
        assert.equal(store().createRun('qr2', 'main', 'user', false).ok, true);
        const proceedRun = { quest: QUEST, state: store().state, run: 'qr2' };
        const queued = await runInProcessPosition(proceedRun, () => add({ run: 'qr1' }));
        assert.equal(queued.run, 'qr1', 'a named run is honoured (queuerun1)');
        assert.equal(queued.processRun, undefined, 'it is not the Proceed\'s work');
        const own = await runInProcessPosition(proceedRun, () => add({ run: 'qr2' }));
        assert.deepEqual([own.run, own.processRun?.run], ['qr2', 'qr2'], 'the Proceed\'s own run named: still its work');
        const unnamed = await runInProcessPosition(proceedRun, () => add());
        assert.deepEqual([unnamed.run, unnamed.processRun?.run], ['qr2', 'qr2'], 'no run named: the Proceed\'s');
        // The queue file keeps it.
        const qfiles: string[] = [];
        const walk = (dir: string): void => {
            for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
                const p = path.join(dir, e.name);
                if (e.isDirectory()) { walk(p); } else if (/\.ya?ml$/.test(e.name) && fs.readFileSync(p, 'utf8').includes(inRun.id)) { qfiles.push(p); }
            }
        };
        walk(SANDBOX);
        assert.ok(qfiles.length > 0, 'the item\'s queue file');
        assert.match(fs.readFileSync(qfiles[0], 'utf8'), /^\s*run: qr1$/m);
        // The tools.
        const refused = await call(ADD_TO_PROMPT_QUEUE_TOOL, { text: 'y', run: 'nope' });
        assert.match(refused.error, /no run "nope"/);
        const added = await call(ADD_TO_PROMPT_QUEUE_TOOL, { text: 'z', run: 'qr2' });
        assert.equal(added.ok, true, JSON.stringify(added));
        const listed = await call(QUEUE_LIST_TOOL, {});
        const runs = (listed.items as Json[]).map((i) => i.run);
        assert.ok(runs.includes('qr2') && runs.includes('qr1') && runs.includes(DEFAULT_RUN), JSON.stringify(runs));
        for (const i of [...queue().items]) { queue().remove(i.id); }
        clean();
    });

    test('RN-16: tomAi_addQueueItem honours `run` inside a Proceed; tomAi_updateQueueItem moves an item', async () => {
        clean();
        for (const run of ['ra1', 'rb1']) { if (!store().runs().some((r) => r.run === run)) { assert.equal(store().createRun(run, 'main', 'user', false).ok, true); } }
        createTodoFromJson(QUEST, { id: 'rgrp1', title: 'g', description: 'g', status: 'group', priority: 'medium', comprised_of: ['rmem1', 'rmem2'] } as never);
        for (const id of ['rmem1', 'rmem2', 'rone1', 'rone2', 'rproc1']) { createTodoFromJson(QUEST, { id, title: id, description: id, status: 'not-started', priority: 'medium' }); }
        const inA = { quest: QUEST, state: store().state, run: 'ra1' };
        const add = (input: object): Promise<Json> => runInProcessPosition(inA, () => call(ADD_TO_PROMPT_QUEUE_TOOL, { confirm: true, ...input }));
        const item = (r: Json): QueuedPrompt => { assert.equal(r.ok, true, JSON.stringify(r)); return queue().getById(r.id) as QueuedPrompt; };
        const prompt = item(await add({ text: 'p', run: 'rb1', session: 'notes' }));
        assert.deepEqual([prompt.run, prompt.session, prompt.processRun], ['rb1', 'notes@rb1', undefined], 'a prompt: in B, B\'s session, not A\'s work');
        const control = item(await add({ run: 'rb1', control: { kind: 'wait-todo', todo: `${QUEST}/rone1` } }));
        assert.deepEqual([control.run, control.processRun], ['rb1', undefined], 'a control item');
        const group = item(await add({ run: 'rb1', group: 'rgrp1' }));
        assert.deepEqual([group.run, group.processRun], ['rb1', undefined], 'a GROUP item');
        const todo = item(await add({ run: 'rb1', todo: 'rone1' }));
        assert.deepEqual([todo.run, todo.processRun], ['rb1', undefined], 'a TODO item');
        const proc = item(await add({ run: 'rb1', process: { id: 'todo_run', todo: `${QUEST}/rproc1` } }));
        assert.deepEqual([proc.run, proc.processRun], ['rb1', undefined], 'a process item');
        const stays = item(await add({ text: 's', session: 'notes' }));
        assert.deepEqual([stays.run, stays.session, stays.processRun?.run], ['ra1', 'notes@ra1', 'ra1'], 'no run named: A\'s, as its work');
        const staysTodo = item(await add({ todo: 'rone2' }));
        assert.equal(staysTodo.run, 'ra1');

        // Moving an item between runs (the editor's run chip moves it with relocateItem, queueStatusChange RN tests).
        const moved = await call(QUEUE_UPDATE_ITEM_TOOL, { queueItemId: prompt.id, run: 'ra1' });
        assert.equal(moved.ok, true, JSON.stringify(moved));
        assert.deepEqual(moved.run, { from: 'rb1', to: 'ra1' });
        assert.deepEqual([queue().getById(prompt.id)?.run, queue().getById(prompt.id)?.session], ['ra1', 'notes@ra1'], 'its session renamed to the run');
        assert.match((await call(QUEUE_UPDATE_ITEM_TOOL, { queueItemId: prompt.id, run: 'nope' })).error, /no run "nope"/);
        assert.match((await call(QUEUE_UPDATE_ITEM_TOOL, { queueItemId: stays.id, run: 'rb1' })).error, /Proceed run/, 'an item of a Proceed run stays');
        (queue().getById(group.id) as QueuedPrompt).status = 'sending';
        assert.match((await call(QUEUE_UPDATE_ITEM_TOOL, { queueItemId: group.id, run: 'ra1' })).error, /staged or pending/, 'a sending item stays');
        (queue().getById(group.id) as QueuedPrompt).status = 'staged';
        for (const i of [...queue().items]) { queue().remove(i.id); }
        clean();
    });

    test('RN-11: two runs of one process', async () => {
        clean();
        await startOn('t-a', 'change', 'chgA');
        await startOn('t-b', 'change', 'chgB');
        assert.deepEqual([stepIn('chgA'), stepIn('chgB')], ['plan', 'plan'], 'both at the first position of change');
        // The tools move one todo's process.
        assert.equal((await call(SET_PROCESS_STATE_TOOL, { todoId: 't-a', step: 'build' })).ok, true);
        assert.deepEqual([stepIn('chgA'), stepIn('chgB')], ['build', 'plan']);
        assert.equal((await call(GET_PROCESS_STATE_TOOL, { todoId: 't-b' })).state.step, 'plan');
        // The PROCESS view moves the run it has selected: chgB's Skip, then chgA stays.
        assert.equal(store().selectRun('chgB').ok, true);
        assert.equal(store().move('skip', undefined, 'user').ok, true);
        assert.deepEqual([stepIn('chgA'), stepIn('chgB')], ['build', 'build']);
        assert.equal(store().apply({ step: 'g1' }, 'user').ok, true);
        assert.deepEqual([stepIn('chgA'), stepIn('chgB')], ['build', 'g1']);
        // Each run's process on a todo of its own, the position in its `processes` entry; no state file.
        const [a, b] = [todosIn('chgA')[0], todosIn('chgB')[0]];
        assert.notEqual(a.todoId, b.todoId);
        assert.deepEqual([a.process, a.levels[0].step, b.process, b.levels[0].step], ['change', 'build', 'change', 'g1']);
        const todoText = fs.readFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), 'utf8');
        assert.match(todoText, new RegExp(`id: ${a.todoId}[\\s\\S]*processes:[\\s\\S]*process: change[\\s\\S]*run: chgA[\\s\\S]*step: build`));
        const config = path.join(QDIR, 'config');
        assert.equal(fs.existsSync(config) && fs.readdirSync(config).some((f) => /^process-state\./.test(f)), false, 'no run state file');
        clean();
    });

    test('RN-12: no process on default; an old run state file is not read', async () => {
        clean();
        store().apply({ process: '' }, 'user');
        assert.equal(store().state.process, '', 'clearing is allowed');
        const refused = store().apply({ process: 'main' }, 'user');
        assert.match(String((refused as { error?: string }).error), /the run "default" runs no process: create a new run to run a process/);
        const tool = JSON.parse(await SET_PROCESS_STATE_TOOL.execute({ process: 'main' }) as string);
        assert.equal(tool.code, 'todoRequired', 'no todo carries a process: start one with tomAi_startProcess');
        assert.match(tool.error, /tomAi_startProcess/);
        const nested = store().startNested('subprocess', 'change', 'go-on', 'user');
        assert.match(String((nested as { error?: string }).error), /runs no process/, 'nothing nests on default');
        // A run state file from before processes ran on todos is not read (02b_rcy2's migration moves it into a todo).
        fs.mkdirSync(path.dirname(fileOf('old')), { recursive: true });
        fs.writeFileSync(fileOf('old'), 'levels:\n  - process: main\n    phase: p1\n    step: build\n');
        fs.writeFileSync(fileOf(DEFAULT_RUN), 'levels:\n  - process: ""\nupdated: 2026-11-16T12:00:00.000Z\nmovedTo: old\n');
        store().reload();
        assert.equal(store().currentRun, DEFAULT_RUN, 'no `movedTo` followed');
        assert.equal(store().runs().some((r) => r.run === 'old'), false, 'a state file names no lane');
        assert.equal(store().selectRun('old').ok, false);
        fs.rmSync(fileOf('old'));
        fs.rmSync(fileOf(DEFAULT_RUN));
        clean();
    });

    test('RN-13: a new run has its default session at once', async () => {
        clean();
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'rn13-sessions-'));
        const seen: string[] = [];
        // As the extension wires it (extension.ts).
        ProcessStateStore.runCreatedHook = (quest, run) => { seen.push(`${quest}/${run}`); ensureRunDefaultSession(folder, run); };
        try {
            assert.equal(store().createRun('nd1', undefined, 'user', false).ok, true);
            const made = await call(CREATE_PROCESS_RUN_TOOL, { run: 'nd2', select: false });
            assert.equal(made.ok, true, JSON.stringify(made));
            assert.deepEqual(seen, [`${QUEST}/nd1`, `${QUEST}/nd2`]);
            assert.deepEqual([readSession(folder, 'default@nd1')?.basedOn, readSession(folder, 'default@nd2')?.basedOn], ['default@default', 'default@default']);
            assert.ok(readSession(folder, 'default@default'), 'the base made first');
            ProcessStateStore.runCreatedHook = () => { throw new Error('boom'); };
            assert.equal(store().createRun('nd3', undefined, 'user', false).ok, true, 'a failing hook leaves the run standing');
            const ext = fs.readFileSync(path.join(EXT_ROOT, 'src', 'extension.ts'), 'utf8');
            assert.match(ext, /ProcessStateStore\.runCreatedHook = \(quest, run\) => \{\s*ensureRunDefaultSession\(TwoTierMemoryService\.instance\.agentSdkSessionsFolder\(quest\), run\);/);
        } finally {
            ProcessStateStore.runCreatedHook = undefined;
            fs.rmSync(folder, { recursive: true, force: true });
            clean();
        }
    });
    test('RN-14: deleting a release lane removes its notification names', () => {
        const notes = new NotificationStore(path.join(SANDBOX, 'notifications', 'notifications.jsonl'));
        setNotificationStore(notes);
        try {
            notes.notify(['docs'], 'q/r', { release: 'tom_uam@1.2.0' });
            notes.notify(['docs'], 'q/r', { release: 'tom_uam@1.3.0' });
            notes.notify(['general'], 'q/r');
            assert.equal(store().createRun('rel-tom_uam-1_2_0', undefined, 'user', false, undefined, { releaseStart: true }).ok, true);
            assert.equal(store().deleteRuns(['rel-tom_uam-1_2_0']).ok, true);
            assert.deepEqual(notes.entries().map((e) => `${e.name}${e.release ? ` ${e.release}` : ''}`), ['docs tom_uam@1.3.0', 'general']);
        } finally {
            setNotificationStore(undefined);
        }
    });

    test('RN-15: deleting a lane the queue keeps alive', async () => {
        clean();
        // As the extension wires it (extension.ts).
        ProcessStateStore.laneQueue = { openItems: (run) => queue().unfinishedRunItems(run), removeRun: (run) => { queue().removeRunQueue(run, 'finished'); } };
        const settingsSource = (): readonly string[] => queue().allRunQueueSettings().map((r) => r.run);
        ProcessStateStore.laneSources.push(settingsSource);
        try {
            queue().setRunQueueSettings('old_chain', { autoSend: false });
            queue().setRunQueueSettings('settings_only', { autoSend: false });
            const sent = await queue().enqueue({ originalText: 'done work', run: 'old_chain', runIsExplicit: true, initialStatus: 'staged', deferSend: true });
            const open = await queue().enqueue({ originalText: 'open work', run: 'old_chain', runIsExplicit: true, initialStatus: 'staged', deferSend: true });
            (queue().getById(sent.id) as QueuedPrompt).status = 'sent';
            assert.ok(store().runs().some((r) => r.run === 'old_chain') && store().runs().some((r) => r.run === 'settings_only'), 'lanes because of the queue');
            const refused = store().deleteRuns(['old_chain', 'settings_only']);
            assert.deepEqual([refused.ok, (refused as { code?: string }).code], [false, 'laneHasItems']);
            assert.match((refused as { error: string }).error, /"old_chain" has 1 unfinished queue item/);
            assert.ok(store().runs().some((r) => r.run === 'settings_only'), 'nothing deleted');
            (queue().getById(open.id) as QueuedPrompt).status = 'sent';
            const deleted = store().deleteRuns(['old_chain', 'settings_only']);
            assert.equal(deleted.ok, true, JSON.stringify(deleted));
            assert.equal(queue().items.filter((i) => i.run === 'old_chain').length, 0, 'its finished items gone');
            assert.ok(!queue().allRunQueueSettings().some((r) => r.run === 'old_chain' || r.run === 'settings_only'), 'its settings gone');
            store().reload();
            assert.ok(!store().runs().some((r) => r.run === 'old_chain' || r.run === 'settings_only'), 'no lane any more');
        } finally {
            ProcessStateStore.laneQueue = undefined;
            ProcessStateStore.laneSources.splice(ProcessStateStore.laneSources.indexOf(settingsSource), 1);
        }
    });
});
