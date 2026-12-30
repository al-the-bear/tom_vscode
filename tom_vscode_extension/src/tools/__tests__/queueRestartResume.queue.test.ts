/**
 * A VS Code restart or window reload while a queue item's turn runs (pefix14; managers/promptQueueManager.ts
 * crash recovery, `isCutShortByRestart`): the real manager under the vscode stub, a walk over two todos.
 *
 *   RR-1 while a prompt is in flight its item is on disk with `awaiting-answer` and the stage being sent as its
 *        `last-dispatched` (persisted before the send)
 *   RR-2 the restart (the manager reads its items from disk again): the item cut short becomes interrupted with the
 *        restart note pending, its todo claim kept, its run not held by the recovery; once its run sends, the same
 *        stage is resent first — the walk's first todo again, in the same session, the note saying the window
 *        restarted and a refusal then was not the user's — and only then the walk goes on to the next todo
 *   RR-3 an item sending but idle between two iterations (nothing in flight) goes back to pending as before; a
 *        control item is never taken for a turn cut short
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'queue-restart-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
/* eslint-disable @typescript-eslint/naming-convention -- config keys */
const CONFIG = JSON.stringify({
    anthropic: {
        apiKeyEnvVar: 'TOM_TEST_ANTHROPIC_KEY',
        profiles: [{ id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk' }],
        configurations: [{ id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' }],
    },
}, null, 2);
/* eslint-enable @typescript-eslint/naming-convention */
const TODOS = ['todos:', '  - id: rr1_albm-first', '    title: First', '    status: not-started', '  - id: rr2_albm-second', '    title: Second', '    status: not-started', ''].join('\n');
for (const [rel, text] of [
    [`_ai/quests/${QUEST}/overview.${QUEST}.md`, '# Q1\n'],
    [`_ai/quests/${QUEST}/todos.${QUEST}.todo.yaml`, TODOS],
    ['.tom/tom_vscode_extension.json', CONFIG],
]) {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;
process.env.TOM_TEST_ANTHROPIC_KEY = 'test-key';

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, isCutShortByRestart, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { RESEND_AFTER_RESTART_NOTE } from '../../utils/pendingQuestion.js';
import { readAllEntries } from '../../storage/queueFileStorage.js';
import { wait } from './_queueWait.js';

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
        globalStorageUri: { fsPath: storage, scheme: 'file' }, storageUri: { fsPath: storage, scheme: 'file' },
        logUri: { fsPath: storage, scheme: 'file' }, globalStoragePath: storage, storagePath: storage, logPath: storage,
        globalState: memento(), workspaceState: memento(), asAbsolutePath: (rel: string) => path.join(EXT_ROOT, rel),
    } as never;
    setExtensionPath(EXT_ROOT);
    TomAiConfiguration.init(context);
    ChatVariablesStore.init(context);
    TimerEngine.init(context);
    PromptQueueManager.init(context);
})();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const handler = AnthropicHandler.instance as any;
const originalSend = handler.sendMessage;
/** Every send, in order: its text and session. */
const sends: Array<{ text: string; session?: string }> = [];
/** While true a send never answers (a turn in flight when the window goes away). */
let hang = true;
handler.sendMessage = (opts: Json) => {
    sends.push({ text: String(opts.userText ?? opts.text ?? opts.message ?? ''), session: opts.sessionKey });
    return hang ? new Promise(() => undefined) : Promise.resolve({ text: 'done', turnsUsed: 1, toolCallCount: 0 });
};

const queue = (): PromptQueueManager => PromptQueueManager.instance;
after(() => {
    handler.sendMessage = originalSend;
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

async function until(what: string, cond: () => boolean, ms = 5000): Promise<void> {
    const end = Date.now() + ms;
    while (!cond()) {
        if (Date.now() > end) { throw new Error(`timed out waiting for ${what}`); }
        // The poll interval of this file's wait-until loop (the condition is checked above).
        await wait(10);
    }
}
const byId = (id: string): QueuedPrompt => queue().items.find((i) => i.id === id)!;
/** The entry file of item `id` as it is on disk. */
const entryText = (id: string): string => {
    const texts = readAllEntries().map((e) => fs.readFileSync(e.filePath, 'utf8'));
    return texts.find((t) => t.includes(id)) ?? '';
};
const todoStatus = (id: string): string => (new RegExp(`id: ${id}\\n(?:.*\\n)*?\\s+status: (\\S+)`).exec(fs.readFileSync(path.join(WS, '_ai', 'quests', QUEST, `todos.${QUEST}.todo.yaml`), 'utf8')) ?? [])[1] ?? '';

describe('a restart resumes the turn it cut short (pefix14)', () => {
    let walkId = '';

    test('QRRQ-1: a prompt in flight is on disk with the stage being sent', async () => {
        const item = await queue().enqueue({ originalText: 'Do the todo ${repeatTodoId}.', repeatCount: 'rr*', session: 'walk', initialStatus: 'pending', deferSend: true });
        walkId = item.id;
        queue().setRunAutoSend('default', true, 'test');
        void queue().sendNext();
        await until('the walk sending its first todo', () => sends.length === 1);
        assert.match(sends[0].text, /rr1_albm-first/);
        assert.equal(byId(walkId).awaitingAnswer, true);
        assert.equal(todoStatus('rr1_albm-first'), 'in-progress', 'claimed');
        const onDisk = entryText(walkId);
        assert.match(onDisk, /awaiting-answer: true/);
        assert.match(onDisk, /last-dispatched:[\s\S]*kind: main[\s\S]*rr1_albm-first/, 'the stage in flight, before it was sent');
    });

    test('QRRQ-2: after the restart the same stage is resent first, then the walk goes on', async () => {
        // The window restarts: the manager reads its items from disk again (crash recovery), the old turn is gone.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const q = queue() as any;
        q._items = [];
        q.restore();
        const item = byId(walkId);
        assert.equal(item.status, 'interrupted');
        assert.equal(item.restartResume, true);
        assert.equal(item.interruptNote, true);
        assert.equal(item.todoClaim?.todoId, 'rr1_albm-first', 'the claim stays');
        // The recovery keeps its run going (a soft-interrupted turn's run stays paused, this one's does not); whether
        // the run sends at window start is its Auto-Start (off here, as by default), so it is switched on.
        assert.equal(q._lostSoftRuns.has('default'), false, 'the recovery does not pause its run');
        hang = false;
        sends.length = 0;
        queue().setRunAutoSend('default', true, 'test');
        await queue().sendNext();
        await until('two sends', () => sends.length >= 2);
        assert.ok(sends[0].text.startsWith(RESEND_AFTER_RESTART_NOTE), sends[0].text.slice(0, 200));
        assert.match(sends[0].text, /Do the todo rr1_albm-first\./, 'the same stage: the first todo again, not skipped');
        assert.match(sends[0].text, /refused by the restart, not by the user/);
        assert.equal(sends[0].session, 'walk', 'the same session: the walk\'s own');
        assert.equal(sends[1].session, 'walk');
        assert.match(sends[1].text, /rr2_albm-second/, 'then the walk goes on');
        assert.doesNotMatch(sends[1].text, /Resent after a VS Code restart/);
        assert.equal(byId(walkId).restartResume, undefined, 'the note is used once');
    });

    test('QRRQ-3: idle between iterations, and control items, start afresh', () => {
        const idle: Json = { id: 'i1', status: 'sending', awaitingAnswer: false, lastDispatched: { kind: 'main', expandedText: 't', transport: 'anthropic' } };
        const inFlight: Json = { id: 'i2', status: 'sending', awaitingAnswer: true, lastDispatched: { kind: 'main', expandedText: 't', transport: 'anthropic' } };
        const control: Json = { id: 'i3', status: 'sending', awaitingAnswer: true, control: { kind: 'wait-time', minutes: 5 }, lastDispatched: { kind: 'main', expandedText: 't', transport: 'anthropic' } };
        assert.deepEqual([idle, inFlight, control].map((i) => isCutShortByRestart(i)), [false, true, false]);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (queue() as any)._applyCrashRecoveryTo([idle, inFlight, control]);
        assert.deepEqual([idle.status, inFlight.status, control.status], ['pending', 'interrupted', 'pending']);
        assert.equal(inFlight.restartResume, true);
        assert.equal(idle.restartResume, undefined);
    });
});
