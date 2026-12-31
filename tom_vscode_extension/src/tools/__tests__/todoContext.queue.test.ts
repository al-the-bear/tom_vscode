/**
 * The todo context's field placeholders in the queue (collab_execution 04_cex2) through the real manager and its real
 * dispatch; only the transport is a stub, which records the prompt and completes the todo it is sent.
 *
 *   TCQ-1 an ordinary walk (a TODO item): `${todo-…}` of the todo it runs, '' for `${todogroup-…}`
 *   TCQ-2 a GROUP walk of a group inside a release todo: `${todogroup-…}` of the group, `${release-…}` of the release
 *         todo in the chain, `${todo-…}` of each member
 *   TCQ-3 `${release-version}` and `${release-folder}` from a release run's variables (the version from its name when
 *         unset), '' outside a release run
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

/* eslint-disable @typescript-eslint/naming-convention -- YAML keys */
const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261209_04_cex2_context-')));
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
  - id: rel1_x
    title: the release
    status: group
    group_kind: release
    release: p@1.2.0
    review: no_review
    comprised_of:
      - rp1_x
  - id: rp1_x
    title: the build phase
    status: group
    group_kind: release_phase
    comprised_of:
      - cg1_x
  - id: cg1_x
    title: the context group
    status: group
    comprised_of:
      - cm1_x
  - id: cm1_x
    title: member in the release
    status: not-started
    scope:
      projects:
        - tom_a
  - id: tt1_x
    title: the ordinary todo
    status: not-started
`);

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { AskUserRegistry } from '../../services/askUserRegistry.js';
import { updateTodoFromJson } from '../../managers/questTodoManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { todoWalkValue } from '../../utils/queueStep3Utils.js';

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

const prompts: string[] = [];
const promptOf = (opts: Json): string => String(opts.userText ?? opts.prompt ?? opts.userMessage ?? opts.text ?? JSON.stringify(opts));
handler.sendMessage = async (opts: Json) => {
    const text = promptOf(opts);
    prompts.push(text);
    const walked = /walk (\w+_x)/.exec(text)?.[1];
    if (walked) { updateTodoFromJson(QUEST, walked, { status: 'completed' } as never); }
    return { text: 'done', turnsUsed: 1, toolCallCount: 0 };
};

function reset(): void {
    queue().autoSendEnabled = false;
    AskUserRegistry.instance.cancel('reset');
    for (const i of [...queue().items]) { queue().remove(i.id); }
    prompts.length = 0;
}
async function run(repeatCount: string, text: string): Promise<QueuedPrompt> {
    const item = await queue().enqueue({ originalText: text, repeatCount, transport: 'anthropic', anthropicProfileId: 'sdk', session: 's-ctx', deferSend: true, initialStatus: 'pending' } as never);
    queue().autoSendEnabled = true;
    await wait(1200);
    return item;
}

describe('the todo context in the queue', () => {
    test('TCQ-1: an ordinary walk', async () => {
        reset();
        await run(todoWalkValue('todo', QUEST, 'tt1_x'), 'walk ${repeatTodoId}: [${todo-title}] [${todo-quest}] [${todogroup-id}] [${release-id}]');
        assert.equal(prompts.length, 1);
        assert.match(prompts[0], /walk tt1_x: \[the ordinary todo\] \[q1\] \[\] \[\]/);
    });

    test('TCQ-2: a GROUP walk inside a release todo', async () => {
        reset();
        await run(todoWalkValue('group', QUEST, 'cg1_x'), 'walk ${repeatTodoId} of ${todogroup-id} (${todogroup-title}) in ${release-release} — ${todo-scope.projects}');
        assert.equal(prompts.length, 1, JSON.stringify(prompts));
        assert.match(prompts[0], /walk cm1_x of cg1_x \(the context group\) in p@1\.2\.0 — - tom_a/);
    });

    test('TCQ-3: the release run\'s version and folder', () => {
        const store = ChatVariablesStore.instance;
        const ctxOf = (run: string): Json => (queue() as Json)._todoContextOf({ id: 'x', run, repeatCount: todoWalkValue('todo', QUEST, 'tt1_x') }, 'tt1_x')();
        assert.deepEqual(ctxOf('rel-p-1_2_0').releaseRun, { version: '1.2.0' }, 'the version from the run\'s name');
        store.withRun('rel-p-1_2_0', () => { store.set('release-version', '1.2.0-rc1', 'user'); store.set('release-folder', 'releases/p/1.2.0', 'user'); });
        assert.deepEqual(ctxOf('rel-p-1_2_0').releaseRun, { version: '1.2.0-rc1', folder: 'releases/p/1.2.0' });
        assert.equal(ctxOf('default').releaseRun, undefined, 'outside a release run');
    });
});
