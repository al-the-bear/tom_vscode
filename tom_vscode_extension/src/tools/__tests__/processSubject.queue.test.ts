/**
 * What a process run works on (vscimpb118): the run's `process-subject` chat variable, set by a process's first
 * step and shown by the extension. Through the real process store and chat variables; the window works on
 * `r1` (`default` runs no process), `r2` is another run of the same process.
 *
 *   PS-1 the context line: "Working on: <subject>" when the run names it; "not named yet" with the instruction
 *        to set it when the process declares `process-subject` in its runParameters; nothing otherwise
 *   PS-2 the store: each run's subject in `runs()` and `subjectOf(run)`, from the run's own variables; the system
 *        prompt's process context of the window's run; tomAi_listProcessRuns answers it; Reset Process clears it
 *        (a declared run parameter)
 *   PS-3 the Run selects name it after the run (chatRunOptions), and the chat panel passes the subjects
 *   PS-4 the views: the PROCESS view's run list and its "Working on" row, the Proceed page's row
 *   PS-5 the preset (vscimpb156): a new run of a process declaring `process-subject` gets the run's name, or the
 *        `subject` given (tomAi_createProcessRun answers it); a process that does not declare it gets nothing and
 *        refuses `subject` (naming runParameters), so does a run with no process; setting a declaring process on a run
 *        without one presets it (a subject set before is kept); Reset Process clears the run parameters and presets the
 *        run's name again; Reset Run (no process afterwards) does not
 */

/* eslint-disable @typescript-eslint/naming-convention -- YAML keys */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261115_vscimpb118_subject-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';

function put(rel: string, text: string): void {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
put(`_ai/quests/${QUEST}/overview.${QUEST}.md`, '# Q1\n');
put('_ai/processes/des/des.process.yaml', [
    'id: des', 'name: Design', 'runParameters: [process-subject, design]', 'phases:', '  - id: p1', '    steps:',
    '      - id: start', '        name: Start', '        prompt: Set up the design.',
    '      - id: work', '        name: Work', '        prompt: Work on it.',
    '    gate:', '      id: g1', '',
].join('\n'));
put('_ai/processes/des/des.md', '# des\n');
put('_ai/processes/plain/plain.process.yaml', [
    'id: plain', 'name: Plain', 'runParameters: [design]', 'phases:', '  - id: p1', '    steps:',
    '      - id: start', '        name: Start', '        prompt: Start.',
    '    gate:', '      id: g1', '',
].join('\n'));
put('_ai/processes/plain/plain.md', '# plain\n');
put('.tom/tom_vscode_extension.json', '{}\n');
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
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { installProcessMoveMarkers, resetProcessRun } from '../../services/processActionService.js';
import { START_PROCESS_TOOL } from '../process-start-tools.js';
import { createTodoFromJson } from '../../managers/questTodoManager.js';
import { CREATE_PROCESS_RUN_TOOL, LIST_PROCESS_RUNS_TOOL } from '../quest-process-tools.js';
import { PROCESS_SUBJECT_VARIABLE, declaresProcessSubject, parseProcessYaml, subjectContextLines } from '../../utils/processDefinition.js';
import { chatRunOptions } from '../../utils/chatPanelRuns.js';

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

const queue = (): PromptQueueManager => PromptQueueManager.instance;
const store = (): ProcessStateStore => ProcessStateStore.instance!;
const chat = (): ChatVariablesStore => ChatVariablesStore.instance;
const setVars = (run: string, vars: Record<string, string>): void => chat().withRun(run, () => { for (const [k, v] of Object.entries(vars)) { chat().set(k, v, 'user'); } });
const EXT = (...p: string[]): string => fs.readFileSync(path.join(EXT_ROOT, ...p), 'utf8');

describe('the run\'s subject (process-subject)', () => {
    test('setup', async () => {
        await ProcessStateStore.ready;
        queue().autoSendEnabled = false;
        for (const r of ['default', 'r1', 'r2']) { queue().setRunQueueSettings(r, { autoSend: false, defaultTransport: 'anthropic' }); }
        // The window works on r1: the `default` run runs no process.
        assert.equal(store().createRun('r1', 'des', 'user', true).ok, true);
        assert.equal(store().createRun('r2', 'des', 'user', false).ok, true);
        assert.equal(store().currentRun, 'r1');
    });

    test('PRSUQU-1: the context line', () => {
        assert.equal(PROCESS_SUBJECT_VARIABLE, 'process-subject');
        const declared = parseProcessYaml(fs.readFileSync(path.join(WS, '_ai/processes/des/des.process.yaml'), 'utf8')).definition!;
        const plain = { ...declared, runParameters: ['design'] };
        assert.equal(declaresProcessSubject(declared), true);
        assert.equal(declaresProcessSubject(plain), false);
        assert.deepEqual(subjectContextLines(declared, 'Revision of tom_specs'), ['Working on: Revision of tom_specs (`${process-subject}`)']);
        assert.deepEqual(subjectContextLines(plain, 'Revision of tom_specs'), ['Working on: Revision of tom_specs (`${process-subject}`)'], 'shown whenever the run names it');
        assert.match(subjectContextLines(declared, '  ')[0], /^Working on: not named yet — .*set the run's `process-subject` chat variable .*tomAi_writeChatVariable/);
        assert.deepEqual(subjectContextLines(plain, undefined), [], 'a process that does not declare it: no line');
    });

    test('PRSUQU-2: the store, the system prompt, the run list tool, Reset Process', async () => {
        // A new run is preset with its name (PS-5); cleared, the context says it is not named yet.
        assert.equal(store().subjectOf(), 'r1', 'preset with the run\'s name');
        setVars('r1', { [PROCESS_SUBJECT_VARIABLE]: '' });
        assert.match(store().contextBlock(), /\nWorking on: not named yet/, 'declared, not set');
        assert.equal(store().subjectOf(), undefined);
        setVars('r2', { [PROCESS_SUBJECT_VARIABLE]: 'Change chg3 on tom_uam' });
        setVars('r1', { [PROCESS_SUBJECT_VARIABLE]: 'Revision of tom_specs' });
        assert.equal(store().subjectOf('r2'), 'Change chg3 on tom_uam');
        assert.equal(store().subjectOf(), 'Revision of tom_specs');
        const byRun = Object.fromEntries(store().runs().map((r) => [r.run, r.subject]));
        assert.deepEqual(byRun, { default: undefined, planning: undefined, 'quest-keeper': undefined, 'quest-master': undefined, r1: 'Revision of tom_specs', r2: 'Change chg3 on tom_uam' });
        const block = store().contextBlock();
        assert.match(block, /^Process: \*\*Design\*\* \(`des`\)\nWorking on: Revision of tom_specs \(`\$\{process-subject\}`\)\n/, block);
        const listed = JSON.parse(await LIST_PROCESS_RUNS_TOOL.execute({} as never));
        assert.equal(listed.runs.find((r: { run: string }) => r.run === 'r2').subject, 'Change chg3 on tom_uam');
        assert.match(LIST_PROCESS_RUNS_TOOL.description, /`subject`: what the run works on, its `process-subject` chat variable/);
        const outcome = await resetProcessRun('process', 'r2');
        assert.equal(outcome.ok, true, JSON.stringify(outcome));
        assert.equal(store().subjectOf('r2'), 'r2', 'a declared run parameter: Reset Process clears it and presets the run\'s name again (vscimpb156)');
        assert.equal(store().subjectOf(), 'Revision of tom_specs', 'the other run keeps its own');
    });

    test('PRSUQU-3: the Run selects', () => {
        assert.deepEqual(chatRunOptions(['r2', 'r3'], 'r2', { r2: 'Change chg3 on tom_uam', default: '' }), [
            { run: 'default', label: 'default' },
            { run: 'r2', label: 'r2 — Change chg3 on tom_uam (PROCESS view)' },
            { run: 'r3', label: 'r3' },
        ]);
        assert.deepEqual(chatRunOptions(['r2'], 'default'), [{ run: 'default', label: 'default (PROCESS view)' }, { run: 'r2', label: 'r2' }]);
        const panel = EXT('src', 'handlers', 'chatPanel-handler.ts');
        assert.match(panel, /options: chatRunOptions\(runs, windowRun, subjects\)/);
        assert.match(panel, /e\.key === PROCESS_SUBJECT_VARIABLE\) \{ this\._sendChatRuns\(\); \}/, 'a new subject updates the selects');
    });

    test('PRSUQU-5: the preset with the run\'s name', async () => {
        // A lane runs no process; a process is started on a todo: declaring process-subject, it gets the lane's name,
        // or the value given.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const start = async (todoId: string, process: string, run: string, variables?: Record<string, string>): Promise<any> => {
            createTodoFromJson(QUEST, { id: todoId, title: todoId, description: todoId, status: 'in-progress', priority: 'medium' } as never);
            assert.equal(JSON.parse(await CREATE_PROCESS_RUN_TOOL.execute({ run, select: false } as never)).ok, true);
            return JSON.parse(await START_PROCESS_TOOL.execute({ todoId, process, run, ...(variables ? { variables } : {}) } as never));
        };
        assert.equal(JSON.parse(await CREATE_PROCESS_RUN_TOOL.execute({ run: 'r4', process: 'des', select: false } as never)).code, 'laneOnly');
        let r = await start('t5', 'des', 'r5');
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.variables[PROCESS_SUBJECT_VARIABLE], 'r5');
        assert.equal(store().subjectOf('r5'), 'r5');
        r = await start('t6', 'des', 'r6', { [PROCESS_SUBJECT_VARIABLE]: 'Revision 2 of tom_specs' });
        assert.equal(r.variables[PROCESS_SUBJECT_VARIABLE], 'Revision 2 of tom_specs');
        assert.equal(store().subjectOf('r6'), 'Revision 2 of tom_specs');
        assert.match(START_PROCESS_TOOL.description, /`process-subject` preset with the lane's name when declared and not given/);
        // A process without the declaration: nothing; a subject refused, naming its runParameters, nothing written.
        r = await start('t7', 'plain', 'r7');
        assert.equal(r.ok, true);
        assert.equal(r.variables, undefined);
        assert.equal(store().subjectOf('r7'), undefined);
        r = await start('t8', 'plain', 'r8', { [PROCESS_SUBJECT_VARIABLE]: 'x' });
        assert.deepEqual([r.ok, r.code], [false, 'undeclaredVariable']);
        assert.match(r.error, /declares no variable "process-subject" \(its runParameters: design\)/);
        // A run with no process gets nothing; setting a declaring process on it presets it.
        assert.equal(store().createRun('r9', undefined, 'user', false).ok, true);
        assert.equal(store().subjectOf('r9'), undefined);
        assert.equal(store().withRun('r9', () => store().apply({ process: 'des' }, 'user')).ok, true);
        assert.equal(store().subjectOf('r9'), 'r9');
        // A subject set before the process is kept.
        assert.equal(store().createRun('r10', undefined, 'user', false).ok, true);
        setVars('r10', { [PROCESS_SUBJECT_VARIABLE]: 'Named first' });
        store().withRun('r10', () => store().apply({ process: 'des' }, 'user'));
        assert.equal(store().subjectOf('r10'), 'Named first');
        // Reset Process presets it again; Reset Run (no process afterwards) does not.
        setVars('r6', { design: 'd1' });
        let outcome = await resetProcessRun('process', 'r6');
        assert.equal(outcome.ok, true, JSON.stringify(outcome));
        assert.equal(store().subjectOf('r6'), 'r6', 'Reset Process: the run\'s name, like a new run');
        assert.equal(chat().customOf('r6', 'design'), undefined, 'the other run parameters cleared');
        outcome = await resetProcessRun('run', 'r5');
        assert.equal(outcome.ok, true, JSON.stringify(outcome));
        assert.equal(store().subjectOf('r5'), undefined, 'Reset Run: no process, no preset');
    });

    test('PRSUQU-4: the PROCESS view and the Proceed page', () => {
        const handler = EXT('src', 'handlers', 'processPanel-handler.ts');
        assert.match(handler, /subject: r\.subject \?\? ''/);
        assert.match(handler, /subject: store\.subjectOf\(\) \?\? '',\s*subjectDeclared: declaresProcessSubject\(entry\?\.definition\)/);
        const view = EXT('media', 'processPanel', 'main.js');
        assert.match(view, /'<span class="run-subject">' \+ esc\(r\.subject\)/);
        assert.match(view, /<label>Working on<\/label>[\s\S]*not named yet/);
        assert.match(EXT('src', 'handlers', 'processAction-handler.ts'), /subject: store\.subjectOf\(\) \?\? ''/);
        assert.match(EXT('media', 'processAction', 'index.html'), /<tr id="subject-row" hidden><th>Working on<\/th><td id="subject"><\/td><\/tr>/);
        assert.match(EXT('media', 'processAction', 'main.js'), /\$\('subject-row'\)\.hidden = !msg\.subject;/);
    });
});
