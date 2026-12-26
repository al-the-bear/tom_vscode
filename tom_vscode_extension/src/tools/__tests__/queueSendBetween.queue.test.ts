/**
 * "Send between iterations" through the real queue manager (src/utils/
 * queueSendBetween.ts, PromptQueueManager), under the vscode stub. Only the
 * transport is a stub, so nothing reaches a model: a turn that is sent stays
 * running (its item `sending`) until the test answers it.
 *
 *   SBQ-1 Send next on the pending item under a running loop marks it (the editor state flags it
 *         `canSendBetween`); a second click unmarks it; an item further down cannot be marked
 *   SBQ-2 the interleaved order: after iteration 1 the loop steps aside (back to pending, counters
 *         kept), the marked item moves in front of it and is sent (its mark cleared); once it is done
 *         the loop resumes with iteration 2 — not iteration 1 again
 *   SBQ-3 paused (auto-send off) at the boundary: the loop holds as before and the mark stays
 *   SBQ-4 the mark survives the queue file (`send-between`)
 *   SBQ-5 Queue next (enqueueNext): pending directly under the running loop and marked to go between its
 *         iterations; with nothing sending, in front of the first pending item and unmarked; no profile or
 *         session pinned (the queue's own apply)
 *   SBQ-7 Queue on top (enqueueTop, vscimpb181: the @CHAT panels' top buttons, the todo panel's switch on top): at
 *         the front of its run's queue, behind the running loop and unmarked, so the loop goes on with its next
 *         iteration; with nothing sending, in front of the run's first waiting item (staged too); another run's
 *         items are not overtaken; its status is the caller's (staged stays staged)
 *   SBQ-8 Queue next counts only its own run (nextpos1): another run's pending items earlier in the queue do not pull
 *         it in front of its run's running walk; it lands directly under the walk, marked to go between its
 *         iterations, and the walk offers Let the next item go first (`letNextGoFirstUnavailable` undefined)
 *   SBQ-9 `runFinished` (remote_control part-notifications) logged by the queue manager when a run's lane goes from
 *         sending to empty (the items sent, the last one's preview), on the manager's own change event; not while an
 *         item of the run is still pending (a pause), nor after an error
 *   SBQ-6 editing a pending item's text: it keeps its place, the queue holds before sending it while the
 *         edit is open (also when it is the marked item between iterations), Save writes the text and sends
 *         it, Cancel keeps the old text; a sent item cannot be opened; closing the editor ends every edit
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'queue-send-between-')));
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
for (const [rel, text] of [[`_ai/quests/${QUEST}/overview.${QUEST}.md`, '# Q1\n'], ['.tom/tom_vscode_extension.json', CONFIG]]) {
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
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { buildQueueEditorState } from '../../handlers/queueEditor-handler.js';
import { configureNotificationLog } from '../../services/notificationLog.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { itemToSendBetween, runningLoopAbove } from '../../utils/queueSendBetween.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';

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
const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
/** The turns sent (their text) and the ones running; a turn ends when the test answers it. */
const sent: string[] = [];
const running: Array<() => void> = [];
handler.sendMessage = (opts: Json) => new Promise((resolve) => {
    const text = String(opts.userText);
    sent.push(text);
    running.push(() => resolve({ text: `done: ${text.slice(0, 30)}`, turnsUsed: 1, toolCallCount: 0 }));
});
after(() => {
    handler.sendMessage = originalSend;
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const queue = (): PromptQueueManager => PromptQueueManager.instance;
const ids = (): string[] => queue().items.map((i) => i.id);
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** The oldest running turn answers. */
async function answer(): Promise<void> {
    const next = running.shift();
    assert.ok(next, 'a turn is running');
    next();
    await wait(250);
}
// The dispatcher is private: the test drives one iteration boundary itself.
const boundary = (item: QueuedPrompt): Promise<string> =>
    (queue() as unknown as { dispatchNextStageForSendingItem(i: QueuedPrompt): Promise<string> }).dispatchNextStageForSendingItem(item);

function clear(): void {
    for (const i of [...queue().items]) { queue().remove(i.id); }
    sent.length = 0;
    running.length = 0;
}

/** A loop of three iterations with its first iteration sent, plus two pending items under it. */
async function loopWithOneIterationDone(): Promise<{ loop: QueuedPrompt; a: QueuedPrompt; b: QueuedPrompt }> {
    clear();
    const loop = await queue().enqueue({ originalText: 'iteration', repeatCount: 3, transport: 'anthropic', deferSend: true });
    const a = await queue().enqueue({ originalText: 'between', transport: 'anthropic', deferSend: true });
    const b = await queue().enqueue({ originalText: 'later', transport: 'anthropic', deferSend: true });
    loop.status = 'sending';
    loop.repeatIndex = 1;
    loop.lastDispatched = { kind: 'main', expandedText: 'iteration', transport: 'anthropic', dispatchedAt: new Date().toISOString() } as QueuedPrompt['lastDispatched'];
    return { loop, a, b };
}

describe('send between iterations', () => {
    test('setup', () => {
        queue().autoSendEnabled = false;
        queue().setDefaultTransport('anthropic', 'sdk');
    });

    test('SBQ-1: marking and unmarking', async () => {
        const { a, b } = await loopWithOneIterationDone();
        assert.ok(runningLoopAbove(queue().items, a.id), 'the editor offers it on the item under the loop');
        assert.equal(runningLoopAbove(queue().items, b.id), undefined, 'not further down');
        assert.equal(queue().toggleSendBetween(a.id), true);
        assert.equal(queue().toggleSendBetween(b.id), undefined, 'cannot mark an item further down');
        assert.equal(queue().toggleSendBetween(a.id), false, 'a second click unmarks');
        assert.equal(queue().getById(a.id)?.sendBetween, undefined);
    });

    test('SBQ-2: iteration 1, the marked item, iteration 2', async () => {
        const { loop, a, b } = await loopWithOneIterationDone();
        queue().toggleSendBetween(a.id);
        queue().autoSendEnabled = true;
        try {
            const outcome = await boundary(loop);
            assert.equal(outcome, 'paused', 'the loop steps aside');
            assert.deepEqual(ids(), [a.id, loop.id, b.id], 'the marked item moved in front of the loop');
            assert.equal(loop.status, 'pending');
            assert.equal(loop.repeatIndex, 1, 'counters kept');
            await wait(250);
            const sentA = queue().getById(a.id)!;
            assert.equal(sentA.status, 'sending', 'the marked item is sent');
            assert.ok(sent.some((t) => t.includes('between')), 'its prompt went out');
            assert.ok(!sent.some((t) => t.includes('iteration')), 'the loop\'s next iteration did not');
            assert.equal(sentA.sendBetween, undefined, 'its mark is cleared');
            assert.equal(queue().getById(loop.id)?.status, 'pending', 'the loop waits behind it');
            // The marked item's answer arrives: it is done; the queue goes on.
            await answer();
            assert.equal(queue().getById(a.id)?.status, 'sent', 'the marked item is done');
            const resumed = queue().getById(loop.id)!;
            assert.equal(resumed.status, 'sending', 'the loop resumes');
            assert.equal(resumed.repeatIndex, 2, 'with iteration 2, not iteration 1 again');
            assert.equal(queue().getById(b.id)?.status, 'pending', 'the rest still waits');
        } finally {
            queue().autoSendEnabled = false;
        }
    });

    test('SBQ-3: paused at the boundary, the loop holds and the mark stays', async () => {
        const { loop, a } = await loopWithOneIterationDone();
        queue().toggleSendBetween(a.id);
        queue().autoSendEnabled = false;
        assert.equal(await boundary(loop), 'paused');
        assert.equal(loop.status, 'sending', 'held as before');
        assert.equal(queue().getById(a.id)?.sendBetween, true, 'the mark stays');
        assert.deepEqual(ids().slice(0, 2), [loop.id, a.id], 'nothing moved');
    });

    test('SBQ-4: the mark survives the queue file', async () => {
        const { a } = await loopWithOneIterationDone();
        queue().toggleSendBetween(a.id);
        const files: string[] = [];
        const walk = (dir: string): void => {
            for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
                const p = path.join(dir, e.name);
                if (e.isDirectory()) { walk(p); } else if (/\.ya?ml$/.test(e.name) && fs.readFileSync(p, 'utf8').includes(a.id)) { files.push(p); }
            }
        };
        walk(SANDBOX);
        assert.ok(files.some((f) => /send-between: true/.test(fs.readFileSync(f, 'utf8'))), 'written as meta send-between');
        clear();
    });

    test('SBQ-5: Queue next', async () => {
        const { loop, a } = await loopWithOneIterationDone();
        const next = await queue().enqueueNext({ originalText: 'urgent', transport: 'anthropic' });
        assert.equal(next.status, 'pending');
        assert.deepEqual(ids().slice(0, 3), [loop.id, next.id, a.id], 'directly under the running loop');
        assert.equal(queue().getById(next.id)?.sendBetween, true, 'marked: sent between the loop\'s iterations');
        assert.equal(next.anthropicProfileId, undefined, 'the queue\'s profile');
        assert.equal(next.session, undefined, 'the queue\'s session');
        // Nothing sending: in front of the pending items, no mark.
        clear();
        queue().autoSendEnabled = false;
        const staged = await queue().enqueue({ originalText: 'staged', transport: 'anthropic', deferSend: true, initialStatus: 'staged' });
        const pending = await queue().enqueue({ originalText: 'pending', transport: 'anthropic', deferSend: true });
        const first = await queue().enqueueNext({ originalText: 'first', transport: 'anthropic', deferSend: true });
        assert.deepEqual(ids(), [staged.id, first.id, pending.id]);
        assert.equal(queue().getById(first.id)?.sendBetween, undefined);
        clear();
    });

    test('SBQ-7: Queue on top', async () => {
        const { loop, a, b } = await loopWithOneIterationDone();
        const top = await queue().enqueueTop({ originalText: 'on top', transport: 'anthropic', deferSend: true, run: 'default' });
        assert.equal(top.status, 'pending');
        assert.deepEqual(ids(), [loop.id, top.id, a.id, b.id], 'the front of the run\'s queue, behind the running loop');
        assert.equal(queue().getById(top.id)?.sendBetween, undefined, 'not between the loop\'s iterations');
        // At the loop's next boundary nothing steps in between: the loop goes on with its next iteration.
        assert.equal(itemToSendBetween(queue().items, loop, 1, true), undefined, 'the loop does not step aside for it');
        // Nothing sending: in front of the run's first waiting item, staged included; another run's items stay ahead.
        clear();
        const other = await queue().enqueue({ originalText: 'other run', transport: 'anthropic', deferSend: true, run: 'r2', runIsExplicit: true });
        const staged = await queue().enqueue({ originalText: 'staged', transport: 'anthropic', deferSend: true, initialStatus: 'staged', run: 'default', runIsExplicit: true });
        const pending = await queue().enqueue({ originalText: 'pending', transport: 'anthropic', deferSend: true, run: 'default', runIsExplicit: true });
        const first = await queue().enqueueTop({ originalText: 'first', transport: 'anthropic', deferSend: true, initialStatus: 'staged', run: 'default', runIsExplicit: true });
        assert.deepEqual(ids(), [other.id, first.id, staged.id, pending.id]);
        assert.equal(queue().getById(first.id)?.status, 'staged', 'the caller\'s status (the queue mode)');
        // A run with nothing waiting: where a new item of the run goes (its end).
        const lone = await queue().enqueueTop({ originalText: 'lone', transport: 'anthropic', deferSend: true, run: 'r3', runIsExplicit: true });
        assert.equal(ids().at(-1), lone.id);
        clear();
    });

    test('SBQ-8: Queue next counts only its own run', async () => {
        clear();
        queue().autoSendEnabled = false;
        // The d4rt case: two quest-keeper items pending since days, then the default run's walk running.
        const k1 = await queue().enqueue({ originalText: 'keeper 1', transport: 'anthropic', deferSend: true, run: 'quest-keeper', runIsExplicit: true });
        const k2 = await queue().enqueue({ originalText: 'keeper 2', transport: 'anthropic', deferSend: true, run: 'quest-keeper', runIsExplicit: true });
        const walk = await queue().enqueue({ originalText: 'iteration', repeatCount: 3, transport: 'anthropic', deferSend: true, run: 'default', runIsExplicit: true });
        walk.status = 'sending';
        walk.repeatIndex = 1;
        walk.lastDispatched = { kind: 'main', expandedText: 'iteration', transport: 'anthropic', dispatchedAt: new Date().toISOString() } as QueuedPrompt['lastDispatched'];
        assert.match(queue().letNextGoFirstUnavailable(walk.id) ?? '', /./, 'nothing to let go first yet');
        const next = await queue().enqueueNext({ originalText: 'urgent', transport: 'anthropic', deferSend: true, run: 'default', runIsExplicit: true });
        assert.deepEqual(ids(), [k1.id, k2.id, walk.id, next.id], 'directly under its own run\'s walk, not in front of the keeper items');
        assert.equal(queue().getById(next.id)?.sendBetween, true, 'marked: sent between the walk\'s iterations');
        assert.equal(queue().letNextGoFirstUnavailable(walk.id), undefined, 'the walk offers Let the next item go first');
        // The queue editor shows both: the mark on the new item, the button enabled on the walk.
        const state = buildQueueEditorState();
        const entry = (id: string): Record<string, unknown> | undefined => {
            const seen: unknown[] = [state];
            while (seen.length) {
                const v = seen.pop();
                if (Array.isArray(v)) { seen.push(...v); continue; }
                if (v && typeof v === 'object') {
                    const o = v as Record<string, unknown>;
                    if (o.id === id && typeof o.status === 'string') { return o; }
                    seen.push(...Object.values(o));
                }
            }
            return undefined;
        };
        assert.equal(entry(next.id)?.sendBetween, true, 'the editor marks the new item');
        assert.equal(entry(walk.id)?.canLetNextGoFirst, true, 'the editor enables Let the next item go first on the walk');
        clear();
    });

    test('SBQ-9: runFinished when a run\'s queue is done', async () => {
        clear();
        queue().autoSendEnabled = false;
        const log = path.join(SANDBOX, 'notifications', 'events.jsonl');
        configureNotificationLog(log, { windowId: 'w-test', quest: () => QUEST, run: () => 'default', who: () => ({ kind: 'extension' }) });
        try {
            const finished = (): Array<Record<string, unknown>> => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
                .filter((e: Record<string, unknown>) => e.type === 'runFinished');
            // A change of the queue makes the manager look (its own change event).
            const poke = async (): Promise<void> => { const x = await queue().enqueue({ originalText: 'poke', transport: 'anthropic', deferSend: true, initialStatus: 'staged', run: 'other', runIsExplicit: true }); queue().remove(x.id); };
            const a = await queue().enqueue({ originalText: 'first step\nmore', transport: 'anthropic', deferSend: true, run: 'r9', runIsExplicit: true });
            const b = await queue().enqueue({ originalText: 'second step', transport: 'anthropic', deferSend: true, run: 'r9', runIsExplicit: true });
            a.status = 'sending';
            await poke();
            a.status = 'sent';
            await poke();
            assert.deepEqual(finished(), [], 'b is still pending (a pause): no finish');
            b.status = 'sending';
            await poke();
            b.status = 'sent';
            await poke();
            const events = finished();
            assert.equal(events.length, 1);
            assert.equal(events[0].run, 'r9');
            assert.deepEqual(events[0].item, { id: b.id, run: 'r9', kind: 'run', preview: '2 items sent; last: second step' });
            // An error is no finish.
            const c = await queue().enqueue({ originalText: 'third', transport: 'anthropic', deferSend: true, run: 'r8', runIsExplicit: true });
            c.status = 'sending';
            await poke();
            c.status = 'error';
            await poke();
            assert.equal(finished().length, 1, 'no finish after an error');
        } finally {
            configureNotificationLog(undefined, undefined);
            clear();
        }
    });

    test('SBQ-6: editing a pending item holds the queue for it', async () => {
        const { loop, a } = await loopWithOneIterationDone();
        queue().toggleSendBetween(a.id);
        assert.equal(queue().beginTextEdit(a.id), true);
        assert.equal(queue().isTextBeingEdited(a.id), true);
        queue().autoSendEnabled = true;
        try {
            assert.equal(await boundary(loop), 'paused', 'the loop steps aside for the marked item');
            await wait(250);
            assert.equal(queue().getById(a.id)?.status, 'pending', 'held: it is being edited');
            assert.equal(queue().getById(loop.id)?.status, 'pending', 'the loop waits behind it');
            assert.equal(ids().indexOf(a.id), 0, 'it keeps its place');
            await queue().endTextEdit(a.id, 'between, edited');
            await wait(250);
            const sent = queue().getById(a.id)!;
            assert.equal(sent.originalText, 'between, edited', 'saved');
            assert.equal(sent.status, 'sending', 'and sent once saved');
            assert.equal(queue().beginTextEdit(a.id), false, 'a sending item cannot be opened');
        } finally {
            queue().autoSendEnabled = false;
        }
        // Cancel keeps the text; closing the editor (no id) ends every open edit.
        clear();
        const p = await queue().enqueue({ originalText: 'keep me', transport: 'anthropic', deferSend: true });
        assert.equal(queue().beginTextEdit(p.id), true);
        await queue().endTextEdit(p.id);
        assert.equal(queue().getById(p.id)?.originalText, 'keep me');
        assert.equal(queue().isTextBeingEdited(p.id), false);
        queue().beginTextEdit(p.id);
        await queue().endTextEdit(undefined);
        assert.equal(queue().isTextBeingEdited(p.id), false, 'closing the editor ends it');
        clear();
    });
});
