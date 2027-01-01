/**
 * The reload round (reloadready1) through the real manager under the vscode stub; the transport is a stub whose
 * turn calls the real `tomAi_readyForReload` inside the item's dispatch (so the park belongs to the item) when the
 * test lets it.
 *
 *   RRQ-1 two running items: the round pauses the runs with auto-send on and tells both to park (no Agent SDK turn
 *         here: with their next tool result); *Preparing for reload* until both park, then *Ready for reload*; the
 *         parked calls keep waiting
 *   RRQ-2 a pending item is not started during the round; after a simulated restart (the part written by the window
 *         before it) the parked call, run again, answers the continuation with its note, the runs go back on exactly,
 *         the pending item starts, the part and the round are removed and USER NOTIFICATIONS lists what continued;
 *         the continuation prompt of the restored call
 *   RRQ-3 a prompt waiting in an ask counts as parked: the window is ready at once
 *   RRQ-5 a window reloads while another still takes part: its part goes, the round stays and names it reloaded
 *   RRQ-4 Cancel: every parked call answers `cancelled`, the runs the round paused resume and a run the user had
 *         paused stays paused; the part is removed; tomAi_readyForReload answers `notRequested` afterwards
 */

/* eslint-disable @typescript-eslint/naming-convention -- config keys */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_270101_reloadready1_queue-')));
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
        profiles: [{ id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk' }],
        configurations: [{ id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' }],
    },
}, null, 2));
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
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { liveReadyForReloadPorts, readyForReloadImpl } from '../ready-for-reload-tool.js';
import {
    configureReloadRound, readReloadRound, readWindowRoundState, reloadBannerModel, writeReloadRound, writeWindowRoundState, type ReloadRound,
} from '../../services/reloadRound.js';
import { SoftInterruptRegistry } from '../../services/softInterrupt.js';
import { openAskContinuationPrompt } from '../../services/openAskRecord.js';
import { configureNotificationLog, readNotificationEvents } from '../../services/notificationLog.js';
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
    configureReloadRound(path.join(storage, 'windows'));
})();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
after(() => {
    handler.sendMessage = originalSend;
    configureReloadRound(undefined);
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const queue = (): PromptQueueManager => PromptQueueManager.instance;

/** Each send: the tool's answer once the test lets its turn park, and the function that ends its turn. */
interface Send { opts: Json; tool: Promise<string>; park(note: string): void; finish(text?: string): void }
const sends: Send[] = [];
handler.sendMessage = (opts: Json) => new Promise((resolve) => {
    let park: (note: string) => void = () => undefined;
    const letPark = new Promise<string>((r) => { park = r; });
    // Chained here, inside the item's dispatch (runAsQueueItem): the call belongs to the item, as a real turn's would.
    const tool = letPark.then((note) => readyForReloadImpl({ note }, liveReadyForReloadPorts()));
    sends.push({ opts, tool, park, finish: (text?: string) => resolve({ text: text ?? 'done', turnsUsed: 1, toolCallCount: 1 }) });
});
const sendOf = (text: string): Send => sends.find((s) => String(s.opts.userText).includes(text))!;
const statusOf = (item: QueuedPrompt): string | undefined => queue().getById(item.id)?.status;
const add = (text: string, status: 'staged' | 'pending' = 'staged', run?: string): Promise<QueuedPrompt> =>
    queue().enqueue({ originalText: text, transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: true, initialStatus: status, ...(run ? { run, runIsExplicit: true } : {}) } as never);
let roundNo = 0;
function newRound(): ReloadRound {
    roundNo++;
    return { id: `rr-test-${roundNo}`, windowId: 'w-starter', quest: QUEST, at: new Date().toISOString() };
}
function clean(): void {
    if (queue().reloadRound) { queue().cancelReloadRound({ by: 'the test' }); }
    queue().autoSendEnabled = false;
    for (const r of ['r2', 'r3']) { queue().setRunHeld(r, true, 'the test'); }
    for (const i of [...queue().items]) { queue().remove(i.id); }
    sends.length = 0;
    writeReloadRound(undefined);
}
const settle = (): Promise<void> => settleQueue({ quietMs: 100 });
const banner = (round: ReloadRound) => reloadBannerModel({ round, own: readWindowRoundState(QUEST), starter: true, nowMs: Date.now(), stillWorkingMs: 600_000 });

describe('the reload round in the queue', () => {
    test('RRQ-1: two running items: Preparing until both park, then Ready', async () => {
        clean();
        queue().setDefaultTransport('anthropic', 'sdk');
        const a = await add('task a');
        const b = await add('task b', 'staged', 'r2');
        void queue().sendNow(a.id);
        void queue().sendNow(b.id);
        await settle();
        assert.deepEqual([statusOf(a), statusOf(b)], ['sending', 'sending']);
        queue().setRunHeld('r2', false, 'the test: r2 sends on its own');
        const round = newRound();
        writeReloadRound(round);
        queue().startReloadRound(round);
        assert.equal((queue() as Json)._settingsOf('r2').autoSend, false, 'no new item starts');
        assert.ok(SoftInterruptRegistry.instance.hasNotice(a.id) && SoftInterruptRegistry.instance.hasNotice(b.id), 'both told to park with their next tool result');
        let part = readWindowRoundState(QUEST)!;
        assert.deepEqual(part.prompts.map((p) => [p.id, p.status]), [[a.id, 'working'], [b.id, 'working']]);
        assert.equal(part.ready, false);
        assert.equal(banner(round)?.title, 'Preparing for reload');
        sendOf('task a').park('writing a; next: test it');
        await settle();
        part = readWindowRoundState(QUEST)!;
        assert.deepEqual(part.prompts.map((p) => [p.id, p.status, p.note ?? '']), [[a.id, 'parked', 'writing a; next: test it'], [b.id, 'working', '']]);
        assert.equal(banner(round)?.state, 'preparing', 'one still works');
        sendOf('task b').park('reading b');
        await settle();
        part = readWindowRoundState(QUEST)!;
        assert.equal(part.ready, true);
        assert.equal(banner(round)?.title, 'Ready for reload');
        assert.ok(banner(round)!.prompts.every((p) => p.mark === 'parked'));
        let answered = false;
        void sendOf('task a').tool.then(() => { answered = true; });
        await settle();
        assert.equal(answered, false, 'the parked call keeps waiting until the reload');
        assert.equal(queue().getById(a.id)?.openAsk?.tool, 'tomAi_readyForReload', 'recorded: it survives the reload');
        queue().cancelReloadRound({ by: 'the test' });
        assert.equal(JSON.parse(await sendOf('task a').tool).outcome, 'cancelled');
        for (const s of sends) { s.finish(); }
        await settle();
    });

    test('RRQ-2: a pending item waits for the reload, everything goes on after it', async () => {
        clean();
        const a = await add('task a2');
        void queue().sendNow(a.id);
        await settle();
        queue().setRunHeld('r2', false, 'the test: r2 sends on its own');
        const round = newRound();
        writeReloadRound(round);
        queue().startReloadRound(round);
        const p = await add('next in r2', 'pending', 'r2');
        await settle();
        assert.equal(statusOf(p), 'pending', 'no item starts during the round');
        sendOf('task a2').park('half through a2; next: finish it');
        await settle();
        assert.equal(readWindowRoundState(QUEST)?.ready, true);
        const logFile = path.join(SANDBOX, 'notifications.jsonl');
        configureNotificationLog(logFile, { windowId: 'w-test', quest: () => QUEST, run: () => 'default', who: () => ({ kind: 'extension' }) });
        try {
            // The restart: the part was written by the window before the reload (another window id); the new window
            // has no round in memory and reads it at start.
            writeWindowRoundState(QUEST, { ...readWindowRoundState(QUEST)!, windowId: 'window-before-the-reload' });
            (queue() as Json)._reloadRound = undefined;
            (queue() as Json)._reloadResumeDone = false;
            assert.deepEqual(queue().reloadRoundSituation(a.id), { kind: 'reloaded', note: 'half through a2; next: finish it' });
            // The restored call, run again for the item: the continuation at once.
            const again = JSON.parse(await readyForReloadImpl({ note: 'half through a2; next: finish it' }, { ...liveReadyForReloadPorts(), queueItemId: () => a.id }));
            assert.equal(again.outcome, 'reloaded');
            assert.match(again.message, /continue where you left off\.\n\nYour note before the reload: half through a2; next: finish it/);
            assert.equal((queue() as Json)._settingsOf('r2').autoSend, true, 'the runs go back on');
            await settle();
            assert.equal(statusOf(p), 'sending', 'the pending item starts after the reload');
            assert.equal(readWindowRoundState(QUEST), undefined, 'the part is removed');
            assert.equal(readReloadRound(), undefined, 'the last part: the round ends');
            const note = readNotificationEvents(logFile).find((e) => (e as Json).type === 'userNotified') as Json;
            assert.ok(note, 'USER NOTIFICATIONS lists what continued');
            assert.match(JSON.stringify(note), /half through a2/);
        } finally {
            configureNotificationLog(undefined, undefined);
        }
        const prompt = openAskContinuationPrompt({ tool: 'tomAi_readyForReload', input: { note: 'x' }, windowId: 'w', startedAt: '' }, 'The window was reloaded; continue where you left off.');
        assert.match(prompt, /parked in tomAi_readyForReload/);
        assert.match(prompt, /carry on from where you were/);
        for (const s of sends) { s.finish(); }
        await settle();
    });

    test('RRQ-3: a prompt waiting in an ask counts as parked', async () => {
        clean();
        const c = await add('task c asks');
        void queue().sendNow(c.id);
        await settle();
        queue()._recordOpenAsk(c.id, { tool: 'tomAi_askUser', input: { questions: ['Which one?'] } });
        const round = newRound();
        writeReloadRound(round);
        queue().startReloadRound(round);
        const part = readWindowRoundState(QUEST)!;
        assert.deepEqual(part.prompts.map((p) => p.status), ['asking']);
        assert.equal(part.ready, true, 'ready at once');
        assert.equal(SoftInterruptRegistry.instance.hasNotice(c.id), false, 'an asking prompt is not told to park');
        assert.equal(banner(round)?.prompts[0].mark, 'asking');
        queue().cancelReloadRound({ by: 'the test' });
        for (const s of sends) { s.finish(); }
        await settle();
    });

    test('RRQ-5: a reloaded window is cleared from the round that goes on', async () => {
        clean();
        const round = newRound();
        writeReloadRound(round);
        queue().startReloadRound(round);
        // Another window still takes part.
        writeWindowRoundState('qother', { ...readWindowRoundState(QUEST)!, quest: 'qother', windowId: 'w-other' });
        writeWindowRoundState(QUEST, { ...readWindowRoundState(QUEST)!, windowId: 'window-before-the-reload' });
        (queue() as Json)._reloadRound = undefined;
        (queue() as Json)._reloadResumeDone = false;
        assert.deepEqual(queue().reloadRoundSituation('no-item'), { kind: 'none' });
        assert.equal(readWindowRoundState(QUEST), undefined, 'this window\'s part is gone');
        assert.equal(readReloadRound()?.id, round.id, 'the round goes on for the other window');
        assert.deepEqual(readReloadRound()?.reloaded, [QUEST]);
        writeWindowRoundState('qother', undefined);
        writeReloadRound(undefined);
    });

    test('RRQ-4: Cancel releases everything and keeps a paused run paused', async () => {
        clean();
        const a = await add('task a4');
        void queue().sendNow(a.id);
        await settle();
        queue().setRunHeld('r2', false, 'the test: r2 sends on its own');
        queue().setRunHeld('r3', true, 'the user paused r3');
        const round = newRound();
        writeReloadRound(round);
        const part = queue().startReloadRound(round);
        assert.ok(part.restoreRuns.includes('r2'));
        assert.ok(!part.restoreRuns.includes('r3'), 'a paused run is not the round\'s to put back');
        sendOf('task a4').park('a4 halfway');
        await settle();
        const done = queue().cancelReloadRound({ by: 'Cancel' });
        assert.equal(done.prompts, 1);
        const answer = JSON.parse(await sendOf('task a4').tool);
        assert.equal(answer.outcome, 'cancelled');
        assert.match(answer.message, /go on where you left off/i);
        assert.equal((queue() as Json)._settingsOf('r2').autoSend, true, 'auto-send put back');
        assert.equal((queue() as Json)._settingsOf('r3').autoSend, false, 'the user\'s pause kept');
        assert.equal(readWindowRoundState(QUEST), undefined);
        assert.equal(queue().reloadRound, undefined);
        assert.equal(JSON.parse(await readyForReloadImpl({ note: 'late' }, { ...liveReadyForReloadPorts(), queueItemId: () => a.id })).notRequested, true);
        for (const s of sends) { s.finish(); }
        await settle();
    });
});
