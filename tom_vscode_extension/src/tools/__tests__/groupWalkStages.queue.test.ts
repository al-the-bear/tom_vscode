/**
 * The group walk's stages and a todo's finished prompt (collab_execution 04_cex1) through the real manager and its
 * real dispatch; only the transport is a stub, which plays the agent and completes the todo it is sent.
 *
 *   GWS-1 a GROUP item with text and a finished prompt: group start, the members, a member's own finished prompt
 *         directly after it, group end — each once, in that order; the start's answer is the group's `last_answer`;
 *         `prompt.stage` of each send
 *   GWS-2 a group with neither text nor a finished prompt: only its members
 *   GWS-3 a TODO item: its finished prompt after it
 *   GWS-4 phases with a member in another quest: the walk runs phase 1, holds at phase 2 while the other quest's
 *         member is open, and goes on once it is completed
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

fs.writeFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), `todos:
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
`);
fs.writeFileSync(path.join(ODIR, 'todos.other.todo.yaml'), 'todos:\n  - id: ob1_x\n    title: the other quest\'s part\n    status: in-progress\n');

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { AskUserRegistry } from '../../services/askUserRegistry.js';
import { findTodoById, updateTodo } from '../../managers/questTodoManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { todoWalkValue } from '../../utils/queueStep3Utils.js';
import { currentQueueRole } from '../../services/queueRoleContext.js';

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

/** Each send: what it was (the stage text's head, or the walked todo) and its prompt.stage. */
const sends: Array<{ what: string; stage: string }> = [];
const promptOf = (opts: Json): string => String(opts.prompt ?? opts.userMessage ?? opts.text ?? JSON.stringify(opts));
handler.sendMessage = async (opts: Json) => {
    const text = promptOf(opts);
    const stage = currentQueueRole()?.stage ?? '';
    const head = /\*\*(Group start|Group end|Todo finished)\*\*/.exec(text)?.[1];
    const walked = /walk (\w+_x)/.exec(text)?.[1];
    sends.push({ what: head ?? walked ?? '?', stage });
    // The agent completes the todo it was sent.
    if (walked) { updateTodo(QUEST, walked, { status: 'completed' } as never); }
    return { text: head === 'Group start' ? 'Started: one file per step.' : 'done', turnsUsed: 1, toolCallCount: 0 };
};

function reset(): void {
    queue().autoSendEnabled = false;
    AskUserRegistry.instance.cancel('reset');
    for (const i of [...queue().items]) { queue().remove(i.id); }
    sends.length = 0;
}
async function run(repeatCount: string, ms = 1500): Promise<QueuedPrompt> {
    const item = await queue().enqueue({ originalText: 'walk ${repeatTodoId}', repeatCount, transport: 'anthropic', anthropicProfileId: 'sdk', session: 's-stages', deferSend: true, initialStatus: 'pending' } as never);
    queue().autoSendEnabled = true;
    await wait(ms);
    return item;
}

describe('the group walk\'s stages', () => {
    test('GWS-1: start, members, a member\'s finished prompt, end', async () => {
        reset();
        await run(todoWalkValue('group', QUEST, 'gs1_x'));
        assert.deepEqual(sends.map((s) => `${s.what}:${s.stage}`), [
            'Group start:group-start', 'gm1_x:group-member', 'Todo finished:todo', 'gm2_x:group-member', 'Group end:group-end',
        ], 'each once, in order');
        assert.equal((findTodoById(QUEST, 'gs1_x') as Json).last_answer, 'Started: one file per step.', 'the start\'s answer');
        const stages = queue().items.filter((i) => i.walkStage).map((i) => [i.walkStage!.kind, i.walkStage!.todo, i.status]);
        assert.deepEqual(stages, [['group-start', 'gs1_x', 'sent'], ['todo-finished', 'gm1_x', 'sent'], ['group-end', 'gs1_x', 'sent']]);
    });

    test('GWS-2: a group without text: only its members', async () => {
        reset();
        await run(todoWalkValue('group', QUEST, 'gp1_x'));
        assert.deepEqual(sends.map((s) => s.what), ['pm1_x']);
        assert.equal(queue().items.some((i) => i.walkStage), false);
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
        await wait(1500);
        assert.deepEqual(sends.map((s) => s.what), ['pa1_x', 'pb1_x'], 'phase 2 once phase 1 ended in both quests');
    });
});
