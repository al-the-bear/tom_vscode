/**
 * The group walk's stages and a todo's finished prompt (collab_execution 04_cex1, walkstages1) through the real
 * manager and its real dispatch; only the transport is a stub, which plays the agent and completes the todo it is sent.
 * The stages are sent inside the walk item, as its pre-prompts and follow-ups are: no stage item is queued.
 *
 *   GWS-1 a GROUP item with text and a finished prompt: group start, the members, a member's own finished prompt
 *         directly after it, group end — each once, in that order; the start's answer is the group's `last_answer`;
 *         `prompt.stage` of each send; no other item is queued, every stage is a run of the item with its answer
 *         (the chips), and the done notification's `${itemAnswer}` holds the stages' answers among the members'
 *   GWS-2 a group with neither text nor a finished prompt: only its members
 *   GWS-3 a TODO item: its finished prompt after it
 *   GWS-4 phases with a member in another quest: the walk runs phase 1, holds at phase 2 while the other quest's
 *         member is open, and goes on once it is completed
 *   GWS-5 an item queued in the lane while the walk runs waits until the walk item is done: nothing gets between
 *         its stages and its members
 *   GWS-6 a reload while the group start is in flight, and again while the group end is: the item is on disk with
 *         the stage in flight; after the restart that stage is sent again (once), and the walk goes on
 *   GWS-7 a stage whose send fails (a refused request, not retried): the item's error names the stage; Resend sends
 *         it again and the walk finishes
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

/* eslint-disable @typescript-eslint/naming-convention -- YAML keys */

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261209_04_cex1_stages-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const QDIR = path.join(WS, '_ai', 'quests', QUEST);
const ODIR = path.join(WS, '_ai', 'quests', 'other');
fs.mkdirSync(QDIR, { recursive: true });
fs.mkdirSync(ODIR, { recursive: true });
fs.writeFileSync(path.join(QDIR, `overview.${QUEST}.md`), '# Q1\n');
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });
fs.writeFileSync(path.join(WS, '.tom', 'tom_vscode_extension.json'), JSON.stringify({
    anthropic: {
        profiles: [{ id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk' }],
        configurations: [{ id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' }],
    },
}, null, 2));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

const TODOS = `todos:
  - id: gs1_x
    title: the bracketed group
    description: Build the parser in small steps.
    guidelines_text: One file per step.
    status: group
    comprised_of:
      - gm1_x
      - gm2_x
    on_done:
      finished_prompt: Run the full tests of the parser.
  - id: gm1_x
    title: member one
    status: not-started
    on_done:
      finished_prompt: Tell the reviewer that member one is in.
  - id: gm2_x
    title: member two
    status: not-started
  - id: gp1_x
    title: the plain group
    status: group
    comprised_of:
      - pm1_x
  - id: pm1_x
    title: plain member
    status: not-started
  - id: tf1_x
    title: a todo with a finished prompt
    status: not-started
    on_done:
      finished_prompt: Note it in the progress file.
  - id: ph1_x
    title: the phased group
    status: group
    comprised_of:
      - pa1_x
      - other/ob1_x
      - pb1_x
    phases:
      - [pa1_x, other/ob1_x]
      - [pb1_x]
  - id: pa1_x
    title: phase one
    status: not-started
  - id: pb1_x
    title: phase two
    status: not-started
`;
fs.writeFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), TODOS);
fs.writeFileSync(path.join(ODIR, 'todos.other.todo.yaml'), 'todos:\n  - id: ob1_x\n    title: the other quest\'s part\n    status: in-progress\n');

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { AskUserRegistry } from '../../services/askUserRegistry.js';
import { findTodoById, updateTodoFromJson, todoFileFormOf } from '../../managers/questTodoManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { todoWalkValue } from '../../utils/queueStep3Utils.js';
import { currentQueueRole } from '../../services/queueRoleContext.js';
import { readAllEntries } from '../../storage/queueFileStorage.js';
import { itemAnswerText } from '../../utils/doneNotification.js';
import { settleQueue, wait } from './_queueWait.js';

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
const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
after(() => { handler.sendMessage = originalSend; });

/** Each send: what it was (the stage text's head, the walked todo, or another prompt) and its prompt.stage. */
const sends: Array<{ what: string; stage: string; text: string }> = [];
const promptOf = (opts: Json): string => String(opts.userText ?? opts.prompt ?? opts.userMessage ?? opts.text ?? JSON.stringify(opts));
/** A stage whose next send hangs (a turn a reload cuts short) or fails, once. */
let hangOn: string | undefined;
let failOn: string | undefined;
/** Run on the next send of a stage (to queue an item meanwhile). */
let onStage: { head: string; run: () => Promise<unknown> } | undefined;
handler.sendMessage = async (opts: Json) => {
    const text = promptOf(opts);
    const stage = currentQueueRole()?.stage ?? '';
    const head = /\*\*(Group start|Group end|Todo finished)\*\*/.exec(text)?.[1];
    const walked = /walk (\w+_x)/.exec(text)?.[1];
    sends.push({ what: head ?? walked ?? (/^other/.test(text) ? 'other' : '?'), stage, text });
    if (head && head === onStage?.head) { const go = onStage.run; onStage = undefined; await go(); }
    if (head && head === hangOn) { hangOn = undefined; return new Promise(() => { /* the turn a reload cuts short */ }); }
    if (head && head === failOn) { failOn = undefined; throw new Error('400 invalid_request_error: the transport broke'); }
    // The agent completes the todo it was sent.
    if (walked) { updateTodoFromJson(QUEST, walked, { status: 'completed' } as never); }
    return { text: head === 'Group start' ? 'Started: one file per step.' : 'done', turnsUsed: 1, toolCallCount: 0 };
};

function reset(): void {
    queue().autoSendEnabled = false;
    AskUserRegistry.instance.cancel('reset');
    for (const i of [...queue().items]) { queue().remove(i.id); }
    sends.length = 0;
    hangOn = undefined;
    failOn = undefined;
    onStage = undefined;
    fs.writeFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), TODOS);
}
async function until(what: string, cond: () => boolean, ms = 5000): Promise<void> {
    const end = Date.now() + ms;
    while (!cond()) {
        if (Date.now() > end) { throw new Error(`timed out waiting for ${what}: ${JSON.stringify(sends.map((x) => x.what))}`); }
        // The poll interval of this file's wait-until loop (the condition is checked above).
        await wait(10);
    }
}
/** The window restarts: the manager reads its items from disk again (crash recovery); the old turn is gone. */
function restart(): void {
    const q = queue() as Json;
    q._items = [];
    q.restore();
}
const entryText = (id: string): string => readAllEntries().map((e) => fs.readFileSync(e.filePath, 'utf8')).find((t) => t.includes(id)) ?? '';
const GROUP_ORDER = ['Group start', 'gm1_x', 'Todo finished', 'gm2_x', 'Group end'];
async function run(repeatCount: string): Promise<QueuedPrompt> {
    const item = await queue().enqueue({ originalText: 'walk ${repeatTodoId}', repeatCount, transport: 'anthropic', anthropicProfileId: 'sdk', session: 's-stages', deferSend: true, initialStatus: 'pending' } as never);
    queue().autoSendEnabled = true;
    await settleQueue();
    return item;
}

describe('the group walk\'s stages', () => {
    test('GWS-1: start, members, a member\'s finished prompt, end', async () => {
        reset();
        const walk = await run(todoWalkValue('group', QUEST, 'gs1_x'));
        assert.deepEqual(sends.map((s) => `${s.what}:${s.stage}`), [
            'Group start:group-start', 'gm1_x:group-member', 'Todo finished:todo', 'gm2_x:group-member', 'Group end:group-end',
        ], 'each once, in order');
        assert.equal((todoFileFormOf(findTodoById(QUEST, 'gs1_x')) as Json).last_answer, 'Started: one file per step.', 'the start\'s answer');
        assert.deepEqual(queue().items.map((i) => i.id), [walk.id], 'no stage item is queued');
        const item = queue().getById(walk.id)!;
        assert.equal(item.status, 'sent');
        assert.deepEqual(item.walkStageRuns?.map((r) => [r.kind, r.todo, r.answerText, !!r.answeredAt]), [
            ['group-start', 'gs1_x', 'Started: one file per step.', true], ['todo-finished', 'gm1_x', 'done', true], ['group-end', 'gs1_x', 'done', true],
        ], 'the stages, each with its answer (the chips)');
        assert.equal(item.walkStageActive, undefined, 'none left in flight');
        assert.deepEqual(item.walkStagesDone, { start: true, finished: ['gm1_x'], end: true });
        const answer = itemAnswerText(item);
        const heads = [...answer.matchAll(/^### (.+)$/gm)].map((m) => m[1]);
        assert.deepEqual(heads, ['group start', 'gm1_x', 'finished: gm1_x', 'gm2_x', 'group end'], 'the done notification\'s answer');
        assert.match(answer, /### group start\n\nStarted: one file per step\./);
    });

    test('GWS-2: a group without text: only its members', async () => {
        reset();
        await run(todoWalkValue('group', QUEST, 'gp1_x'));
        assert.deepEqual(sends.map((s) => s.what), ['pm1_x']);
        assert.equal(queue().items.length, 1);
        assert.equal(queue().items[0].walkStageRuns, undefined, 'no stage sent');
    });

    test('GWS-3: a TODO item\'s finished prompt', async () => {
        reset();
        await run(todoWalkValue('todo', QUEST, 'tf1_x'));
        assert.deepEqual(sends.map((s) => `${s.what}:${s.stage}`), ['tf1_x:todo', 'Todo finished:todo']);
    });

    test('GWS-4: phases and a member in another quest', async () => {
        reset();
        const item = await run(todoWalkValue('group', QUEST, 'ph1_x'));
        assert.deepEqual(sends.map((s) => s.what), ['pa1_x'], 'phase 1; phase 2 waits for the other quest');
        const held = queue().getById(item.id)!;
        assert.equal(held.status, 'todo-blocked');
        assert.match(JSON.stringify(held), /pb1_x/, 'held at the phase-2 member');
        fs.writeFileSync(path.join(ODIR, 'todos.other.todo.yaml'), 'todos:\n  - id: ob1_x\n    title: the other quest\'s part\n    status: completed\n');
        queue().recheckHeldItems();
        queue().autoSendEnabled = true;
        await settleQueue();
        assert.deepEqual(sends.map((s) => s.what), ['pa1_x', 'pb1_x'], 'phase 2 once phase 1 ended in both quests');
        fs.writeFileSync(path.join(ODIR, 'todos.other.todo.yaml'), 'todos:\n  - id: ob1_x\n    title: the other quest\'s part\n    status: in-progress\n');
    });

    test('GWS-5: an item queued meanwhile waits for the walk item', async () => {
        reset();
        let other: QueuedPrompt | undefined;
        onStage = {
            head: 'Group start',
            run: async () => { other = await queue().enqueue({ originalText: 'other prompt', transport: 'anthropic', anthropicProfileId: 'sdk', session: 's-other', initialStatus: 'pending' } as never); },
        };
        const walk = await run(todoWalkValue('group', QUEST, 'gs1_x'));
        assert.ok(other, 'queued while the group start ran');
        assert.deepEqual(sends.map((s) => s.what), [...GROUP_ORDER, 'other'], 'nothing between the stages and the members');
        assert.equal(queue().getById(walk.id)!.status, 'sent');
        assert.equal(queue().getById(other!.id)!.status, 'sent');
    });

    test('GWS-6: a reload during the group start or the group end sends that stage again', async () => {
        reset();
        hangOn = 'Group start';
        const walk = await queue().enqueue({ originalText: 'walk ${repeatTodoId}', repeatCount: todoWalkValue('group', QUEST, 'gs1_x'), transport: 'anthropic', anthropicProfileId: 'sdk', session: 's-stages', deferSend: true, initialStatus: 'pending' } as never);
        queue().autoSendEnabled = true;
        await until('the group start in flight', () => sends.length === 1 && queue().getById(walk.id)?.awaitingAnswer === true);
        assert.match(entryText(walk.id), /walk-stage-active: 0/, 'the stage in flight is on disk');
        assert.match(entryText(walk.id), /last-dispatched:[\s\S]*kind: walkStage/);
        queue().autoSendEnabled = false;
        restart();
        hangOn = 'Group end';
        queue().autoSendEnabled = true;
        await queue().sendNext();
        await until('the group end in flight', () => sends.filter((x) => x.what === 'Group end').length === 1 && queue().getById(walk.id)?.awaitingAnswer === true);
        assert.deepEqual(sends.map((x) => x.what), ['Group start', ...GROUP_ORDER], 'the group start again, then the walk');
        assert.equal((todoFileFormOf(findTodoById(QUEST, 'gs1_x')) as Json).last_answer, 'Started: one file per step.', 'the resent start\'s answer');
        queue().autoSendEnabled = false;
        restart();
        sends.length = 0;
        queue().autoSendEnabled = true;
        await queue().sendNext();
        await until('the walk done', () => queue().getById(walk.id)?.status === 'sent');
        assert.deepEqual(sends.map((x) => x.what), ['Group end'], 'only the group end again');
        const item = queue().getById(walk.id)!;
        assert.deepEqual(item.walkStageRuns?.map((r) => [r.kind, !!r.answeredAt]), [['group-start', true], ['todo-finished', true], ['group-end', true]], 'each stage once');
        assert.deepEqual(queue().items.map((i) => i.id), [walk.id]);
    });

    test('GWS-7: a failed stage, and Resend', async () => {
        reset();
        failOn = 'Group end';
        const walk = await run(todoWalkValue('group', QUEST, 'gs1_x'));
        const failed = queue().getById(walk.id)!;
        assert.equal(failed.status, 'error', JSON.stringify({ status: failed.status, error: failed.error }));
        assert.match(failed.error ?? '', /Stage group end: 400 invalid_request_error: the transport broke/, 'the error names the stage');
        assert.equal(failed.lastDispatched?.kind, 'walkStage');
        sends.length = 0;
        await queue().resendLastPrompt(walk.id);
        await until('the walk done', () => queue().getById(walk.id)?.status === 'sent');
        assert.deepEqual(sends.map((x) => x.what), ['Group end'], 'the group end again, nothing more');
        const item = queue().getById(walk.id)!;
        assert.deepEqual(item.walkStageRuns?.map((r) => [r.kind, r.answerText]), [['group-start', 'Started: one file per step.'], ['todo-finished', 'done'], ['group-end', 'done']]);
        assert.equal(item.walkStageActive, undefined);
    });
});
