/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Processes on todos (release_cycles 02b_rcy1b): the process state store keeps every position in a todo's
 * `processes` entry (managers/todoProcessPositions.ts), through the real store, the chat variables, Proceed and its
 * process-move marker, under the vscode stub.
 *
 *   TPS-1 the store reads and writes a todo's entry; it re-reads the todo before a move (a hand edit counts)
 *   TPS-2 two todos' processes in one lane: the view picks one (the window's focus), Proceed of one and its marker
 *         move that todo only, while the view shows the other
 *   TPS-3 a write through a pointer entry writes the record in its own quest; the pointer stays as it is
 *   TPS-4 the declared variables: the view's todo's entry while nothing is sent, the sent item's todo's while it is;
 *         an undeclared one stays with the lane
 *   TPS-5 no module but the migration's names a run state file (a grep over src/)
 *   TPS-6 the focus (02b_rcy3): unpinned, it follows the lane's queue — the process whose item is sending, else the one
 *         whose item is next; a pick pins it whatever sends; Unpin follows again; a lane picked releases the pin
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261209_02b_rcy1b_store-')));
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
put('_ai/quests/q2/overview.q2.md', '# Q2\n');
put('_ai/processes/flow/flow.process.yaml', [
    'id: flow', 'name: Flow', 'runParameters: [design]', 'phases:', '  - id: p1', '    steps:',
    '      - id: plan', '        name: Plan', '        prompt: Plan ${design}.',
    '      - id: build', '        name: Build', '        prompt: Build.',
    '      - id: ship', '        name: Ship', '        prompt: Ship.', '',
].join('\n'));
put('_ai/processes/flow/flow.md', '# Flow\n');
put('.tom/tom_vscode_extension.json', '{}\n');
/** The first position, a fresh object each time (the same one twice would be written as a YAML alias). */
const at0 = (): object => ({ levels: [{ process: 'flow', phase: 'p1', step: 'plan' }] });
put(`_ai/quests/${QUEST}/todos.${QUEST}.todo.yaml`, YAML.stringify({ todos: [
    { id: 'ta', title: 'Todo A', description: 'A.', status: 'in-progress', processes: [{ process: 'flow', run: 'lane1', position: at0(), variables: { design: 'A-design' } }] },
    { id: 'tb', title: 'Todo B', description: 'B.', status: 'in-progress', processes: [{ process: 'flow', run: 'lane1', position: at0(), variables: { design: 'B-design' } }] },
    { id: 'tp', ref: 'q2/tp' },
] }));
put('_ai/quests/q2/todos.q2.todo.yaml', YAML.stringify({ todos: [
    { id: 'tp', title: 'The record', description: 'In q2.', status: 'in-progress', processes: [{ process: 'flow', run: 'lane2', position: at0() }] },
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
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { readAllTodos } from '../../managers/questTodoManager.js';
import { listTodoProcesses, readTodoProcess } from '../../managers/todoProcessPositions.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { confirmProcessAction, installProcessMoveMarkers } from '../../services/processActionService.js';
import { runInProcessPosition } from '../../services/processRunContext.js';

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

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const store = (): ProcessStateStore => ProcessStateStore.instance!;
const queue = (): PromptQueueManager => PromptQueueManager.instance;
const chat = (): ChatVariablesStore => ChatVariablesStore.instance;
const stepOf = (quest: string, todoId: string): string => readTodoProcess({ quest, todoId, process: 'flow' })!.levels[0].step;
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const key = (todoId: string) => ({ quest: QUEST, todoId, process: 'flow' });

describe('processes on todos', () => {
    test('setup', async () => {
        await ProcessStateStore.ready;
        queue().autoSendEnabled = false;
        for (const r of ['lane1', 'lane2']) { queue().setRunQueueSettings(r, { autoSend: false }); }
        assert.equal(store().activeQuest, QUEST);
        assert.deepEqual(listTodoProcesses(QUEST).map((t) => [t.todoId, t.run]).sort(), [['ta', 'lane1'], ['tb', 'lane1'], ['tp', 'lane2']]);
    });

    test('TPSQ-1: the store reads and writes the todo\'s entry, re-reading it before a move', () => {
        assert.equal(store().selectTodoProcess(key('ta')).ok, true);
        assert.deepEqual([store().currentRun, store().currentTodoProcess?.todoId, store().state.step], ['lane1', 'ta', 'plan']);
        assert.equal(store().move('skip', undefined, 'user').ok, true);
        assert.equal(stepOf(QUEST, 'ta'), 'build', 'written into ta\'s entry');
        assert.equal(stepOf(QUEST, 'tb'), 'plan', 'tb untouched');
        const raw = readAllTodos(QUEST).find((t) => t.id === 'ta')!;
        const entry = (raw.processes as Json[])[0];
        assert.deepEqual([entry.run, entry.variables.design, entry.history.at(-1).by], ['lane1', 'A-design', 'user'], 'lane, variables and the move\'s history kept');
        // Another writer moves it back by hand: the next move starts from what the todo holds now.
        fs.writeFileSync(TODOS, fs.readFileSync(TODOS, 'utf8').replace(/(id: ta[\s\S]*?step: )build/, '$1plan'));
        assert.equal(stepOf(QUEST, 'ta'), 'plan');
        assert.equal(store().move('skip', undefined, 'user').ok, true);
        assert.equal(stepOf(QUEST, 'ta'), 'build', 'from plan (re-read), not from the build the store held');
        // No state file is written.
        assert.equal(fs.existsSync(path.join(QDIR, 'config')) && fs.readdirSync(path.join(QDIR, 'config')).some((f) => f.startsWith('process-state.')), false);
    });

    test('TPSQ-2: two todos\' processes in one lane; Proceed and the marker move their own todo', async () => {
        assert.equal(store().selectTodoProcess(key('tb')).ok, true);
        assert.deepEqual([store().currentRun, store().currentTodoProcess?.todoId, store().state.step], ['lane1', 'tb', 'plan']);
        const proceed = await confirmProcessAction('proceed', undefined, '');
        assert.equal(proceed.ok, true, JSON.stringify(proceed));
        const [prompt, marker] = queue().items;
        assert.deepEqual([prompt.processRun?.todoId, prompt.processRun?.process, prompt.run, marker.processRun?.todoId], ['tb', 'flow', 'lane1', 'tb'], 'the items name the todo, in its lane');
        assert.equal(queue().stepRunProgress(QUEST, 0, 'lane1', { todoId: 'tb', process: 'flow' })?.left, 1);
        assert.equal(queue().stepRunProgress(QUEST, 0, 'lane1', { todoId: 'ta', process: 'flow' }), undefined, 'ta\'s step is not running');
        // The view shows ta now; tb's marker still moves tb.
        assert.equal(store().selectTodoProcess(key('ta')).ok, true);
        const taBefore = stepOf(QUEST, 'ta');
        (queue().getById(prompt.id) as QueuedPrompt).status = 'sent';
        queue().setRunAutoSend('lane1', true, 'test');
        await queue().sendNext();
        await wait(60);
        queue().setRunAutoSend('lane1', false, 'test');
        assert.equal(queue().getById(marker.id)?.status, 'sent');
        assert.equal(stepOf(QUEST, 'tb'), 'build', 'tb moved by its marker');
        assert.equal(stepOf(QUEST, 'ta'), taBefore, 'ta did not');
        assert.equal(store().currentTodoProcess?.todoId, 'ta', 'the view stays on ta');
        // The picker lists both, the shown one marked.
        assert.deepEqual(store().todoProcesses().filter((t) => t.run === 'lane1').map((t) => [t.todoId, t.current]).sort(), [['ta', true], ['tb', false]]);
        // The PROCESS view's todo picker posts the todo and process; the host shows that todo's process.
        const view = fs.readFileSync(path.join(EXT_ROOT, 'media', 'processPanel', 'main.js'), 'utf8');
        // The picker groups the todo processes by lane (02b_rcy3; its DOM in processFocusViews.dom.test.ts).
        assert.match(view, /<select id="sel-todo" title="The todo whose process this view shows and moves/);
        assert.match(view, /post\(\{ type: 'selectTodo', todoId: parts\[0\], process: parts\[1\], owner: parts\[2\] \|\| undefined \}\)/);
        const host = fs.readFileSync(path.join(EXT_ROOT, 'src', 'handlers', 'processPanel-handler.ts'), 'utf8');
        assert.match(host, /msg\.type === 'selectTodo'[\s\S]{0,200}store\.selectTodoProcess\(/);
        for (const i of [...queue().items]) { queue().remove(i.id); }
    });

    test('TPSQ-3: a write through a pointer', () => {
        const before = fs.readFileSync(TODOS, 'utf8');
        assert.equal(store().selectTodoProcess(key('tp')).ok, true);
        assert.deepEqual([store().currentRun, store().state.step], ['lane2', 'plan']);
        assert.equal(store().move('skip', undefined, 'user').ok, true);
        assert.equal(stepOf('q2', 'tp'), 'build', 'the record in q2 moved');
        assert.equal(stepOf(QUEST, 'tp'), 'build', 'read through the pointer');
        assert.match(fs.readFileSync(TODOS, 'utf8'), /- id: tp\n {4}ref: q2\/tp\n/, 'the pointer stays as it is');
        assert.equal(fs.readFileSync(TODOS, 'utf8').length, before.length);
    });

    test('TPSQ-4: the declared variables of the active todo process', async () => {
        assert.equal(store().selectTodoProcess(key('ta')).ok, true);
        assert.equal(store().move('skip', undefined, 'user').ok, true, 'ta on to ship, tb stays at build');
        assert.equal(chat().getRaw('design'), 'A-design', 'the view\'s todo\'s entry');
        assert.equal(chat().toTemplateValues()['custom.design'], 'A-design');
        chat().set('note', 'lane-note', 'user');
        chat().set('design', 'A-2', 'user');
        assert.equal(readTodoProcess(key('ta'))!.variables.design, 'A-2', 'a declared one is written into the entry');
        assert.equal(readTodoProcess(key('ta'))!.variables.note, undefined, 'an undeclared one is not');
        assert.equal(chat().laneCustomOf('lane1', 'note'), 'lane-note', 'it stays with the lane');
        assert.equal(chat().laneCustomOf('lane1', 'design'), undefined, 'the declared one is no lane value');
        // While tb's item is sent: tb's.
        const tbState = readTodoProcess(key('tb'))!.levels[0];
        assert.notEqual(tbState.step, store().state.step, 'tb stands elsewhere than the view\'s ta');
        const sent = await runInProcessPosition({ quest: QUEST, todoId: 'tb', process: 'flow', run: 'lane1', state: tbState },
            async () => [chat().getRaw('design'), chat().getRaw('note'), store().variables().step]);
        assert.deepEqual(sent, ['B-design', 'lane-note', tbState.step], 'the sent item\'s todo process, its position as queued; the lane\'s own');
        assert.equal(chat().getRaw('design'), 'A-2', 'the view\'s again');
    });

    test('TPSQ-5: no module but the migration names a run state file', () => {
        const allowed = new Set([
            'utils/legacyProcessStateFiles.ts', 'utils/aiFormatMigration.ts', 'utils/defaultRunMigration.ts', 'utils/questFormat.ts',
            // The migration of the state files into todos (02b_rcy2) and its fill-in at each start.
            'utils/processStateMigration.ts', 'services/processStateFillIn.ts',
        ]);
        const offenders: string[] = [];
        const walk = (dir: string): void => {
            for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
                const abs = path.join(dir, e.name);
                const rel = path.relative(path.join(EXT_ROOT, 'src'), abs).split(path.sep).join('/');
                if (e.isDirectory()) { if (e.name !== '__tests__') { walk(abs); } continue; }
                if (!e.name.endsWith('.ts') || allowed.has(rel) || rel.startsWith('utils/formatV11/')) { continue; }
                const text = fs.readFileSync(abs, 'utf8');
                if (/process-state\.|processStateFile|runStateFileName|runOfStateFile|readStateStack|writeStateStack/.test(text)) { offenders.push(rel); }
            }
        };
        walk(path.join(EXT_ROOT, 'src'));
        assert.deepEqual(offenders, [], 'only the migration reads the old run state files');
    });
    test('TPSQ-6: the focus follows the lane, a pick pins it', () => {
        const items: Array<{ id: string; status: string; run: string; processRun: object }> = [];
        const item = (id: string, status: string, todoId: string) => ({ id, status, run: 'lane1', processRun: { quest: QUEST, todoId, process: 'flow', run: 'lane1' } });
        ProcessStateStore.queueItems = () => items;
        try {
            assert.equal(store().selectTodoProcess(key('ta')).ok, true);
            assert.equal(store().focusPinned, true, 'a pick pins');
            items.push(item('x', 'sending', 'tb'));
            store().refocus();
            assert.equal(store().currentTodoProcess?.todoId, 'ta', 'pinned: whatever sends');
            store().unpinTodoProcess();
            assert.deepEqual([store().focusPinned, store().currentTodoProcess?.todoId], [false, 'tb'], 'followed: the one sending');
            items.splice(0, items.length, item('y', 'pending', 'ta'));
            store().refocus();
            assert.equal(store().currentTodoProcess?.todoId, 'ta', 'else the one whose item is next');
            items.splice(0, items.length);
            store().refocus();
            assert.equal(store().currentTodoProcess?.todoId, 'ta', 'else the one shown last');
            assert.equal(store().selectTodoProcess(key('tb')).ok, true);
            assert.equal(store().selectRun('lane2').ok, true);
            assert.equal(store().focusPinned, false, 'a lane picked releases the pin on another lane');
            assert.equal(store().currentTodoProcess?.todoId, 'tp');
        } finally {
            ProcessStateStore.queueItems = () => [];
        }
    });
});
