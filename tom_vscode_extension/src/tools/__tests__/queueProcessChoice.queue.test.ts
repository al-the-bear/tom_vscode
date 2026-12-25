/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The process picked when a todo, a group or a `<prefix>*` walk is queued (release_cycles 02b_rcy4) through the real
 * queue manager under the vscode stub; the transport is a stub that plays the agent.
 *
 *   QPCQUEUE-1 a single todo: explicit runs the process on it (its entry in the todo), none sends it as a plain prompt
 *              item, the work type looks it up
 *   QPCQUEUE-2 a group: the process runs on the group todo (its entry there, the members by its loop)
 *   QPCQUEUE-3 a walk with an explicit process starts it on each walked todo in turn, each todo's entry written
 *   QPCQUEUE-4 a walk with the work type: each walked todo's own work type; one without sends the walk's prompt
 *   QPCQUEUE-5 continue: a process in progress on the todo in the lane goes on where it stands
 *   QPCQUEUE-6 the choice stored on the item, read back from its entry file, shown, and changed while staged
 *   QPCQUEUE-7 the tools: `process` on tomAi_addQueueItem and tomAi_updateQueueItem, and each refusal
 *   QPCQUEUE-8 the picker (QuickPick stubbed): its rows, Enter, the remember button writing work_type, Escape
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261210_02b_rcy4_queue-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const QDIR = path.join(WS, '_ai', 'quests', QUEST);
fs.mkdirSync(QDIR, { recursive: true });
fs.mkdirSync(path.join(SANDBOX, '.tom'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_root.yaml'), 'root: true\n');
fs.writeFileSync(path.join(QDIR, `overview.${QUEST}.md`), '# Q1\n');
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_vscode_extension.json'), JSON.stringify({
    anthropic: {
        profiles: [{ id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk' }],
        configurations: [{ id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' }],
    },
}, null, 2));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

/** The processes of the sandbox. */
const PROCESSES: Record<string, unknown> = {
    todo_main: { id: 'todo_main', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'One for ${todo-id}.' }, { id: 's2', prompt: 'Two for ${todo-id}.' }] }] },
    todo_alt: { id: 'todo_alt', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'Alt for ${todo-id}.' }] }] },
    group_main: { id: 'group_main', categories: ['todo-execution'], input: { kind: 'group' }, phases: [{ id: 'a', steps: [{ id: 'todos', loop: { over: 'todos', process: 'todo_main' } }] }] },
    prompt_qa: { id: 'prompt_qa', categories: ['queued-prompt-execution'], input: { kind: 'prompt' }, phases: [{ id: 'a', steps: [{ id: 'check', prompt: 'QA.' }] }] },
};
for (const [id, def] of Object.entries(PROCESSES)) {
    fs.mkdirSync(path.join(WS, '_ai', 'processes', id), { recursive: true });
    fs.writeFileSync(path.join(WS, '_ai', 'processes', id, `${id}.process.yaml`), YAML.stringify(def));
}

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { findTodoById, updateTodo } from '../../managers/questTodoManager.js';
import { addQueueItemImpl, updateQueueItemImpl } from '../prompt-queue-tools.js';
import { livePromptQueueAccess } from '../chat-enhancement-tools.js';
import { positionFromYaml } from '../../utils/processStateYaml.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';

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
    TimerEngine.init(context);
    PromptQueueManager.init(context);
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
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
after(() => { handler.sendMessage = originalSend; });

const turns: string[] = [];
let script: (text: string, n: number) => Promise<string> | string = () => 'done';
handler.sendMessage = async (opts: Json) => {
    turns.push(String(opts.userText));
    return { text: await script(String(opts.userText), turns.length), turnsUsed: 1, toolCallCount: 0 };
};
const live = (item: QueuedPrompt): QueuedPrompt => queue().getById(item.id) as QueuedPrompt;

/** Write the quest's todo file. */
function writeTodos(todos: Array<Record<string, unknown>>): void {
    fs.writeFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), YAML.stringify({ todos: todos.map((t) => ({ description: `do ${String(t.id)}`, priority: 'medium', created: '2026-12-09', ...t })) }));
}
function reset(): void {
    for (const f of fs.readdirSync(QDIR)) { if (/^todos-(archived|deleted)\./.test(f)) { fs.rmSync(path.join(QDIR, f)); } }
    for (const run of ['r1', 'default']) { queue().setRunAutoSend(run, false, 'test'); }
    for (const i of [...queue().items]) { queue().remove(i.id); }
    turns.length = 0;
    script = () => 'done';
}
async function runLane(ms = 600, run = 'r1'): Promise<void> {
    queue().setRunAutoSend(run, true, 'test');
    await wait(ms);
}
const enqueue = (opts: Record<string, unknown>): Promise<QueuedPrompt> =>
    queue().enqueue({ run: 'r1', runIsExplicit: true, transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: true, initialStatus: 'pending', ...opts } as never);
const entryOf = (todo: string, process: string): Json => (findTodoById(QUEST, todo)?.processes ?? []).find((e: Json) => e.process === process);
const doneAt = (todo: string, process: string): string => {
    const s = entryOf(todo, process) ? positionFromYaml(entryOf(todo, process).position) : undefined;
    return s ? s.levels.map((l) => `${l.process}:${l.step}${l.completed ? ' (completed)' : ''}`).join(' > ') : 'none';
};
/** A tool access whose lanes are the sandbox's. */
const access = { ...livePromptQueueAccess, runs: () => ['default', 'r1', 'r2'], windowRun: () => 'r1', callerQueuedBy: () => undefined, checkWorkTypePin: undefined };


describe('the process of a queued todo, group or walk', () => {
    test('setup', () => {
        queue().setDefaultTransport('anthropic', 'sdk');
        queue().setRunQueueSettings('r1', { workType: { todo: 'todo_main' } });
    });

    test('QPCQUEUE-1: a single todo', async () => {
        reset();
        writeTodos([{ id: 't1', title: 'One', status: 'not-started' }, { id: 't2', status: 'not-started' }, { id: 't3', status: 'not-started' }]);
        const explicit = await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'todo:q1/t1', processChoice: 'explicit', workType: 'todo_alt' });
        const none = await enqueue({ originalText: 'Plain ${repeatTodoId}', repeatCount: 'todo:q1/t2', processChoice: 'none', workType: 'none' });
        // The agent of the plain prompt completes its todo, as a walk iteration expects.
        script = (text) => { if (/Plain t2/.test(text)) { updateTodo(QUEST, 't2', { status: 'completed' }); } return 'ok'; };
        const byType = await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'todo:q1/t3', processChoice: 'workType' });
        await runLane(3000);
        assert.ok(turns.some((t) => /Alt for t1\./.test(t)), JSON.stringify(turns));
        assert.equal(doneAt('t1', 'todo_alt'), 'todo_alt:s1 (completed)', 'the entry in t1');
        assert.equal(live(explicit).process?.id, 'todo_alt');
        assert.ok(turns.some((t) => /Plain t2/.test(t)), 'none: the plain prompt');
        assert.equal(live(none).process, undefined);
        assert.equal(entryOf('t2', 'todo_main'), undefined);
        assert.ok(turns.some((t) => /Two for t3\./.test(t)), 'the work type: the lane\'s todo_main');
        assert.equal(live(byType).process?.id, 'todo_main');
    });

    test('QPCQUEUE-2: a group', async () => {
        reset();
        writeTodos([{ id: 'g1', title: 'G', status: 'group', comprised_of: ['m1', 'm2'] }, { id: 'm1', status: 'not-started' }, { id: 'm2', status: 'not-started' }]);
        const item = await enqueue({ originalText: 'Group ${repeatTodoId}', repeatCount: 'group:q1/g1', processChoice: 'explicit', workType: 'group_main' });
        await runLane(2500);
        assert.equal(live(item).process?.id, 'group_main');
        assert.ok(entryOf('g1', 'group_main'), 'the entry on the group todo');
        assert.deepEqual(turns.filter((t) => /for m\d/.test(t)).map((t) => /(One|Two) for (m\d)/.exec(t)!.slice(1).join(' ')), ['One m1', 'Two m1', 'One m2', 'Two m2'], 'the members through its loop');
    });

    test('QPCQUEUE-3: a walk, explicit', async () => {
        reset();
        writeTodos([{ id: 'w1', status: 'not-started' }, { id: 'w2', status: 'not-started' }]);
        const walk = await enqueue({ originalText: 'Walk ${repeatTodoId}', repeatCount: 'w*', todoIdPattern: 'w*', processChoice: 'explicit', workType: 'todo_alt' });
        await runLane(2500);
        assert.deepEqual(turns.map((t) => /Alt for (w\d)/.exec(t)?.[1] ?? t), ['w1', 'w2'], 'the process on each walked todo in turn, no walk prompt');
        assert.equal(doneAt('w1', 'todo_alt'), 'todo_alt:s1 (completed)');
        assert.equal(doneAt('w2', 'todo_alt'), 'todo_alt:s1 (completed)');
        assert.equal(live(walk).status, 'sent');
        assert.equal(queue().items.filter((i) => i.process?.id === 'todo_alt').length, 2, 'a process item per walked todo');
    });

    test('QPCQUEUE-4: a walk, the work type of each todo', async () => {
        reset();
        queue().setRunQueueSettings('r1', { workType: undefined });
        writeTodos([{ id: 'w1', status: 'not-started', work_type: 'todo_alt' }, { id: 'w2', status: 'not-started' }]);
        script = (text) => { if (/Walk w2/.test(text)) { updateTodo(QUEST, 'w2', { status: 'completed' }); } return 'ok'; };
        await enqueue({ originalText: 'Walk ${repeatTodoId}', repeatCount: 'w*', todoIdPattern: 'w*', processChoice: 'workType' });
        await runLane(2500);
        queue().setRunQueueSettings('r1', { workType: { todo: 'todo_main' } });
        assert.ok(turns.some((t) => /Alt for w1\./.test(t)), JSON.stringify(turns));
        assert.ok(turns.some((t) => /Walk w2/.test(t)), 'no work type: the walk\'s prompt');
        assert.equal(entryOf('w2', 'todo_alt'), undefined);
    });

    test('QPCQUEUE-5: continue', async () => {
        reset();
        writeTodos([{ id: 't1', status: 'in-progress', processes: [{ process: 'todo_main', run: 'r1', position: { levels: [{ process: 'todo_main', phase: 'a', phaseIteration: 1, step: 's2', stepIteration: 1, substep: '', substepIteration: 1 }] } }] }]);
        await enqueue({ originalText: 'Do', repeatCount: 'todo:q1/t1', processChoice: 'explicit', workType: 'todo_main' });
        await runLane();
        assert.deepEqual(turns.map((t) => /(One|Two) for t1/.exec(t)?.[1]), ['Two'], 'it goes on where it stands');
    });

    test('QPCQUEUE-6: the stored choice and its change', async () => {
        reset();
        writeTodos([{ id: 'w1', status: 'not-started' }]);
        const walk = await enqueue({ originalText: 'Walk', repeatCount: 'w*', todoIdPattern: 'w*', processChoice: 'explicit', workType: 'todo_alt', initialStatus: 'staged' });
        assert.equal(queue().workTypeLineOf(live(walk)), 'process: todo_alt on each walked todo (explicit)');
        (queue() as unknown as { persist(): void }).persist();
        const file = fs.readdirSync(path.join(WS, '_ai', 'queue')).map((f) => path.join(WS, '_ai', 'queue', f)).find((f) => fs.readFileSync(f, 'utf8').includes(walk.id));
        assert.match(fs.readFileSync(file!, 'utf8'), /process-choice: explicit/);
        assert.equal(queue().updateItemWorkType(walk.id, 'none', 'none'), true);
        assert.deepEqual([live(walk).processChoice, live(walk).workType], ['none', 'none']);
        assert.equal(queue().workTypeLineOf(live(walk)), 'process: none (a plain walk)');
        assert.equal(queue().updateItemWorkType(walk.id, ''), true, 'no pin: the work type');
        assert.equal(live(walk).processChoice, 'workType');
    });

    test('QPCQUEUE-7: the tools', async () => {
        reset();
        writeTodos([{ id: 't1', status: 'not-started' }, { id: 'g1', status: 'group', comprised_of: ['t1'] }, { id: 't9', status: 'in-progress', processes: [{ process: 'todo_main', run: 'r2' }] }]);
        const add = async (input: Json) => JSON.parse(await addQueueItemImpl(access as never, { deferSend: true, ...input }));
        const ok1 = await add({ todo: 't1', run: 'r1', process: 'todo_alt' });
        assert.equal(ok1.ok, true, JSON.stringify(ok1));
        assert.deepEqual([ok1.processChoice, live(queue().getById(ok1.id)!).workType], ['explicit', 'todo_alt']);
        const none = await add({ group: 'g1', run: 'r1', process: 'none' });
        assert.deepEqual([none.processChoice, live(queue().getById(none.id)!).workType], ['none', 'none']);
        const unset = await add({ text: 'Walk', repeatCount: 'w*', run: 'r1' });
        assert.equal(unset.processChoice, 'workType', 'unset: the work type');
        const refused = async (input: Json, code: string) => {
            const r = await add(input);
            assert.deepEqual([r.ok, r.code], [false, code], JSON.stringify(r));
        };
        await refused({ group: 'g1', run: 'r1', process: 'todo_main' }, 'processInputMismatch');
        await refused({ todo: 't1', run: 'r1', process: 'prompt_qa' }, 'processInputMismatch');
        await refused({ todo: 't9', run: 'r1', process: 'todo_main' }, 'processInOtherLane');
        await refused({ todo: 't1', run: 'default', process: 'todo_main' }, 'defaultLaneNoProcess');
        await refused({ text: 'x', run: 'r1', process: 'todo_main' }, 'invalidProcess');
        const updated = JSON.parse(await updateQueueItemImpl(access as never, { queueItemId: ok1.id, process: 'none' }));
        assert.deepEqual([updated.ok, updated.process, updated.processChoice], [true, 'none', 'none']);
        const back = JSON.parse(await updateQueueItemImpl(access as never, { queueItemId: ok1.id, process: '' }));
        assert.deepEqual([back.process, back.processChoice], [null, 'workType']);
        const bad = JSON.parse(await updateQueueItemImpl(access as never, { queueItemId: ok1.id, process: 'group_main' }));
        assert.equal(bad.ok, true, 'a group process on a single todo fits (its wrapper)');
        const mismatch = JSON.parse(await updateQueueItemImpl(access as never, { queueItemId: none.id, process: 'todo_main' }));
        assert.equal(mismatch.code, 'processInputMismatch');
    });

    test('QPCQUEUE-8: the picker', async () => {
        reset();
        writeTodos([{ id: 't1', status: 'not-started' }]);
        const { liveProcessPickerModel, showProcessPicker, rememberWorkType, processPickerRows } = await import('../../handlers/queueProcessPicker.js');
        const model = liveProcessPickerModel(QUEST, { kind: 'todo', quest: QUEST, id: 't1' }, 'r1');
        assert.equal(model.preselected, 'workType');
        assert.equal(model.workType.value, 'todo_main');
        assert.deepEqual(processPickerRows(model).filter((r) => !r.separator).map((r) => r.key),
            ['none', 'workType', 'explicit:todo-execution:group_main', 'explicit:todo-execution:todo_alt', 'explicit:todo-execution:todo_main']);
        const picks = (vscodeStub.stub.window as Json).__quickPicks as Json[];
        const shown = (): Json => picks[picks.length - 1];
        // A row of the QuickPick by its key: the row's label (the picker shows the rows of processPickerRows).
        const labelOf = (key: string): string => processPickerRows(model).find((r) => r.key === key)!.label;
        const row = (key: string): Json => shown().items.find((i: Json) => i.label === labelOf(key));
        let answer = showProcessPicker(model, 'Queue todo t1');
        assert.equal(shown().activeItems[0].label, labelOf('workType'), 'the work type preselected');
        assert.equal(shown().items.filter((i: Json) => i.kind === -1).length, 1, 'a separator per category');
        shown().__accept([row('explicit:todo-execution:todo_alt')]);
        assert.deepEqual(await answer, { choice: 'explicit', process: 'todo_alt', pin: 'todo_alt', remember: false });
        answer = showProcessPicker(model, 'Queue todo t1');
        shown().__button(row('explicit:todo-execution:todo_alt'));
        const remembered = await answer;
        assert.equal(remembered?.remember, true);
        assert.equal(rememberWorkType({ kind: 'todo', quest: QUEST, id: 't1' }, remembered!), 'todo_alt');
        assert.equal((findTodoById(QUEST, 't1') as Json).work_type, 'todo_alt', 'written as the todo\'s work type');
        assert.equal(liveProcessPickerModel(QUEST, { kind: 'todo', quest: QUEST, id: 't1' }, 'r1').workType.value, 'todo_alt', 'and preselected from then on');
        answer = showProcessPicker(model, 'Queue todo t1');
        shown().hide();
        assert.equal(await answer, undefined, 'Escape: nothing');
    });
});
