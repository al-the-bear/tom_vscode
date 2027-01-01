/**
 * A todo's profile and chat variables (vscimpb174) through the real queue manager and its real dispatch; only the
 * transport is a stub. It plays the agent: a turn completes the walked todo in the real todo file.
 *
 *   TP-1 a `<prefix>*` walk: each todo naming a profile is sent with it — its pre-prompt (the todo the iteration is
 *        about to run) too — the others with the item's; the running iteration's profile is shown
 *        (iterationTodoProfileOf) and the repetition answer names it
 *   TP-2 a GROUP item and a TODO item run their todo with its profile; a continuation (the completion check) too
 *   TP-3 chat variables: set in the item's run while the todo runs, the `todo` variable `<quest>/<id>`; put back
 *        after it (a variable that had no value removed, `todo` cleared); `restore: false` keeps them
 *   TP-4 a profile this window does not have: queuing refuses it naming the todo (decision 3); a todo given such a
 *        profile after it was queued stops the item in error naming the todo, before it is claimed
 *   TP-5 (profkind1) a walk whose todos mix the families (an Agent SDK profile and one with our own history) in one
 *        session is queued and runs, each todo with its profile in the session's slot of its kind; a TODO item whose
 *        todo names a profile, and todos that all name profiles of one family, run with them
 */

/* eslint-disable @typescript-eslint/naming-convention -- YAML keys */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261202_vscimpb174_profile-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const QDIR = path.join(WS, '_ai', 'quests', QUEST);
fs.mkdirSync(QDIR, { recursive: true });
fs.writeFileSync(path.join(QDIR, `overview.${QUEST}.md`), '# Q1\n');
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });
fs.writeFileSync(path.join(WS, '.tom', 'tom_vscode_extension.json'), JSON.stringify({
    anthropic: {
        apiKeyEnvVar: 'TOM_TEST_ANTHROPIC_KEY',
        profiles: [
            { id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk' },
            { id: 'sdk-strong', name: 'SDK strong', systemPrompt: '', configurationId: 'c-sdk2' },
            { id: 'direct', name: 'Direct', systemPrompt: '', configurationId: 'c-direct' },
            { id: 'direct2', name: 'Direct two', systemPrompt: '', configurationId: 'c-direct' },
        ],
        configurations: [
            { id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' },
            { id: 'c-sdk2', name: 'Agent SDK strong', model: 'claude-strong', transport: 'agentSdk' },
            { id: 'c-direct', name: 'Direct', model: 'claude-direct', transport: 'direct' },
        ],
    },
}, null, 2));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;
process.env.TOM_TEST_ANTHROPIC_KEY = 'test-key';

fs.writeFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), `todos:
  - id: tp1_x
    title: strong one
    status: not-started
    profile: sdk-strong
  - id: tp2_x
    title: plain two
    status: not-started
  - id: tp3_x
    title: strong three
    status: not-started
    profile: sdk-strong
  - id: grp1_x
    title: the group
    status: group
    comprised_of:
      - gm1_x
      - gm2_x
  - id: gm1_x
    title: member one
    status: not-started
    profile: sdk-strong
  - id: gm2_x
    title: member two
    status: not-started
  - id: solo1_x
    title: the solo todo
    status: not-started
    profile: sdk-strong
  - id: cv1_x
    title: with variables
    status: not-started
    chat_variables:
      values:
        reviewer: alice
        depth: full
  - id: cv2_x
    title: keeps its variables
    status: not-started
    chat_variables:
      values:
        mode: night
      restore: false
  - id: bad1_x
    title: an unknown profile
    status: not-started
    profile: gone-profile
  - id: mix1_x
    title: a direct one
    status: not-started
    profile: direct
  - id: mix2_x
    title: a plain one beside it
    status: not-started
  - id: fam1_x
    title: direct family one
    status: not-started
    profile: direct
  - id: fam2_x
    title: direct family two
    status: not-started
    profile: direct2
`);

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { AskUserRegistry } from '../../services/askUserRegistry.js';
import { findTodoById, updateTodoFromJson } from '../../managers/questTodoManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { todoWalkValue } from '../../utils/queueStep3Utils.js';
import { settleQueue } from './_queueWait.js';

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
const vars = (): ChatVariablesStore => ChatVariablesStore.instance!;
const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
after(() => { handler.sendMessage = originalSend; });

/** Each turn: the profile it ran with, the todo it walked, what the run's chat variables held, the iteration's profile shown. */
const turns: Array<{ profile?: string; todo?: string; text: string; seen: Record<string, unknown>; shown?: string }> = [];
let script: (todo: string | undefined, n: number) => string = () => 'done';
let current: QueuedPrompt | undefined;
// The prompt the turn sends (`userText`), never the whole call: its tool list holds words the turns are told apart by.
const promptOf = (opts: Json): string => String(opts.userText ?? opts.prompt ?? opts.userMessage ?? opts.text ?? JSON.stringify(opts));
handler.sendMessage = async (opts: Json) => {
    const text = promptOf(opts);
    const todo = /walk (\w+_x)/.exec(text)?.[1];
    turns.push({
        profile: opts.profile?.id,
        todo,
        text,
        seen: { reviewer: vars().getRaw('reviewer'), depth: vars().getRaw('depth'), mode: vars().getRaw('mode'), todo: vars().getRaw('todo') },
        shown: current ? queue().iterationTodoProfileOf(current.id) : undefined,
    });
    return { text: script(todo, turns.length), turnsUsed: 1, toolCallCount: 0 };
};
const complete = (id: string | undefined): void => { if (id) { updateTodoFromJson(QUEST, id, { status: 'completed' } as never); } };

function reset(): void {
    queue().autoSendEnabled = false;
    AskUserRegistry.instance.cancel('reset');
    for (const i of [...queue().items]) { queue().remove(i.id); }
    turns.length = 0;
    current = undefined;
    script = (todo) => { complete(todo); return `did ${todo}`; };
}
async function run(repeatCount: string, opts: Record<string, unknown> = {}): Promise<QueuedPrompt> {
    const item = await queue().enqueue({ originalText: 'walk ${repeatTodoId}', repeatCount, transport: 'anthropic', anthropicProfileId: 'sdk', session: 's-profile', deferSend: true, initialStatus: 'pending', ...opts } as never);
    current = item;
    queue().autoSendEnabled = true;
    await settleQueue();
    return item;
}
const live = (item: QueuedPrompt): QueuedPrompt => queue().getById(item.id) as QueuedPrompt;

describe('a todo\'s profile and chat variables', () => {
    test('QTPQ-1: a prefix walk runs each todo with its own profile, the others with the item\'s', async () => {
        reset();
        const item = await run('tp*', { prePrompts: [{ text: 'prepare walk ${repeatTodoId}', status: 'pending', repeatCount: 1 }] });
        const main = turns.filter((t) => !/prepare/.test(t.text));
        assert.deepEqual(main.map((t) => [t.todo, t.profile]), [['tp1_x', 'sdk-strong'], ['tp2_x', 'sdk'], ['tp3_x', 'sdk-strong']]);
        const pre = turns.find((t) => /prepare/.test(t.text));
        assert.equal(pre?.profile, 'sdk-strong', 'the pre-prompt runs with the profile of the todo its iteration runs (tp1_x)');
        assert.deepEqual(main.map((t) => t.shown), ['sdk-strong', undefined, 'sdk-strong'], 'the running iteration\'s profile is shown');
        const answers = live(item).repetitionAnswers ?? [];
        assert.equal(answers.find((a) => a.key === 'tp1_x')?.profile, 'sdk-strong', 'the answer chip names it');
        assert.equal(answers.find((a) => a.key === 'tp2_x')?.profile, undefined);
        assert.equal(live(item).status, 'sent');
    });

    test('QTPQ-2: a GROUP item and a TODO item, a continuation too', async () => {
        reset();
        await run(todoWalkValue('group', QUEST, 'grp1_x'));
        assert.deepEqual(turns.map((t) => [t.todo, t.profile]), [['gm1_x', 'sdk-strong'], ['gm2_x', 'sdk']]);
        reset();
        // The first turn leaves the todo in-progress: the continuation runs with its profile too.
        script = (_todo, n) => { if (n === 2) { complete('solo1_x'); } return `turn ${n}`; };
        await run(todoWalkValue('todo', QUEST, 'solo1_x'));
        await settleQueue();
        assert.equal(turns.length, 2, 'one continuation');
        assert.deepEqual(turns.map((t) => t.profile), ['sdk-strong', 'sdk-strong']);
    });

    test('QTPQ-3: chat variables set while the todo runs, put back after', async () => {
        reset();
        vars().set('reviewer', 'bob', 'user');
        vars().remove('depth');
        vars().remove('mode');
        vars().set('todo', '', 'user');
        await run(todoWalkValue('todo', QUEST, 'cv1_x'));
        assert.deepEqual(turns[0].seen, { reviewer: 'alice', depth: 'full', mode: '', todo: `${QUEST}/cv1_x` }, 'set while it runs, `todo` names it');
        assert.equal(vars().getRaw('reviewer'), 'bob', 'back to its value before');
        assert.equal(vars().getRaw('depth'), '', 'it had none: removed');
        assert.equal(vars().getRaw('todo'), '', '`todo` cleared');
        reset();
        await run(todoWalkValue('todo', QUEST, 'cv2_x'));
        assert.equal(turns[0].seen.mode, 'night');
        assert.equal(vars().getRaw('mode'), 'night', 'restore: false keeps it');
        assert.equal(vars().getRaw('todo'), '', '`todo` is cleared either way');
        vars().remove('mode');
    });

    test('QTPQ-4: a profile this window does not have', async () => {
        reset();
        await assert.rejects(run(todoWalkValue('todo', QUEST, 'bad1_x')), /Todo bad1_x names the profile "gone-profile", which this window's configuration does not have/);
        assert.equal(turns.length, 0);
        // Queued while it was fine, changed before its turn: an error naming the todo, the todo not claimed.
        reset();
        updateTodoFromJson(QUEST, 'tp2_x', { status: 'not-started' } as never);
        const item = await queue().enqueue({ originalText: 'walk ${repeatTodoId}', repeatCount: todoWalkValue('todo', QUEST, 'tp2_x'), transport: 'anthropic', anthropicProfileId: 'sdk', session: 's-profile', deferSend: true, initialStatus: 'pending' } as never);
        updateTodoFromJson(QUEST, 'tp2_x', { profile: 'gone-profile' } as never);
        queue().autoSendEnabled = true;
        await settleQueue();
        assert.equal(turns.length, 0, 'nothing sent');
        assert.equal(live(item).status, 'error');
        assert.match(String(live(item).error), /Todo tp2_x names the profile "gone-profile"/);
        assert.equal(findTodoById(QUEST, 'tp2_x')?.status, 'not-started', 'not claimed');
        updateTodoFromJson(QUEST, 'tp2_x', { profile: '' } as never);
    });

    test('QTPQ-5: one session, both families (profkind1)', async () => {
        reset();
        // mix1_x runs with `direct` (our own history), mix2_x with the item's `sdk` (an Agent SDK session): one session,
        // each in its slot of that kind; nothing is refused.
        const mixed = await run('mix*');
        assert.deepEqual(turns.map((t) => [t.todo, t.profile]), [['mix1_x', 'direct'], ['mix2_x', 'sdk']]);
        assert.equal(live(mixed).status, 'sent');
        // A TODO item whose todo names its profile runs every prompt with it.
        reset();
        updateTodoFromJson(QUEST, 'mix1_x', { status: 'not-started' });
        const one = await run(todoWalkValue('todo', QUEST, 'mix1_x'), { session: 's-mix-one' });
        assert.deepEqual([turns.map((t) => t.profile), live(one).status, live(one).error], [['direct'], 'sent', undefined]);
        // Every todo names a profile of one family: the item's own (another family) is not used by any prompt.
        reset();
        const both = await run('fam*', { session: 's-family' });
        assert.deepEqual(turns.map((t) => [t.todo, t.profile]), [['fam1_x', 'direct'], ['fam2_x', 'direct2']]);
        assert.equal(live(both).status, 'sent');
    });
});
