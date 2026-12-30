/**
 * A subscription limit (weekly / 5-hour) stops the item as running out of credit does (rmcfollow9), through the real
 * queue manager under the vscode stub. Only the transport is a stub: `AnthropicHandler.sendMessage` runs a scripted
 * turn that answers, or fails with the transport's SubscriptionLimitError or the CLI's failure text
 * (handlers/__tests__/agent-sdk-subscription-limit.test.ts tests the transport itself).
 *
 *   SLQ-1 the event's limit (seven_day, its reset): the item is parked in `waiting` for its profile until the reset
 *         plus the skew, its mark (profile, limit, reset, message) set, the run not paused; no turn sleeps
 *   SLQ-2 the text case: "rate_limit — You've hit your weekly limit · resets 12pm (Europe/Madrid)" — the same stop,
 *         the reset parsed; SLQ-3 a five_hour limit
 *   SLQ-4 a profile that switches by itself (`outOfBudget.autoSwitch`): the stage is sent at once on the fallback with
 *         the out-of-budget prompt; another item of the stopped profile then runs on the fallback too
 *   SLQ-5 Continue on profile chosen by hand: the parked item is sent on the picked profile with the out-of-budget
 *         prompt; Resume at reset keeps it parked and marks the choice
 *   SLQ-6 the timed resume: once its instant has come, the health check sends the stopped stage again on the same
 *         profile with LIMIT_RESUME_NOTE
 *   SLQ-7 a parked item of profile A holds the items that would run on A (another run waits) but not a send on B
 *   SLQ-8 a turn that succeeds on A releases A's parked items back to pending in their place; B's stay
 *   SLQ-9 Retry all waiting releases a run's parked items in their order — an item parked before its profile was
 *         recorded (an entry file without `waiting-profile`) too — and tomAi_resendQueueItem `allWaiting` calls it
 *   SLQ-10 a stop continued by a resend (out of credit, Continue on profile) sends the stage once: its counters were
 *         not rolled back, so the frame after the resend does not send it again
 */

/* eslint-disable @typescript-eslint/naming-convention -- config keys */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261230_rmcfollow9_limit-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const QDIR = path.join(WS, '_ai', 'quests', QUEST);
fs.mkdirSync(QDIR, { recursive: true });
fs.writeFileSync(path.join(QDIR, `overview.${QUEST}.md`), '# Q1\n');
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });
fs.writeFileSync(path.join(WS, '.tom', 'tom_vscode_extension.json'), JSON.stringify({
    anthropic: {
        profiles: [
            { id: 'sdk', name: 'Plan A', systemPrompt: '', configurationId: 'c-sdk', outOfBudget: { fallbackProfileId: 'sdk2' } },
            { id: 'auto', name: 'Plan auto', systemPrompt: '', configurationId: 'c-sdk', outOfBudget: { fallbackProfileId: 'sdk2', autoSwitch: true } },
            { id: 'sdk2', name: 'Plan B', systemPrompt: '', configurationId: 'c-sdk' },
        ],
        configurations: [{ id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' }],
    },
}, null, 2));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { LIMIT_RESUME_NOTE, SubscriptionLimitError } from '../../utils/outOfBudget.js';
import { RATE_LIMIT_RESET_SKEW_MS } from '../../services/agent-sdk-retry.js';
import { resendQueueItemImpl } from '../../tools/prompt-queue-tools.js';
import { livePromptQueueAccess } from '../../tools/chat-enhancement-tools.js';
import { settleQueue, waitForQueue } from './_queueWait.js';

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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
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
const live = (id: string): QueuedPrompt => queue().getById(id) as QueuedPrompt;

/** A scripted turn: the profile it ran on, its text, and how it ends. */
interface Turn { profile: string; text: string; end(answer: string): void; fail(err: Error): void }
const turns: Turn[] = [];
handler.sendMessage = (opts: Json) => new Promise((resolve, reject) => {
    turns.push({
        profile: String(opts.profile?.id ?? ''),
        text: String(opts.userText),
        end: (answer) => resolve({ text: answer, turnsUsed: 1, toolCallCount: 0 }),
        fail: (err) => reject(err),
    });
});

const RESET_MS = Date.now() + 30 * 60_000;
const weekly = (): SubscriptionLimitError => new SubscriptionLimitError({ limitType: 'seven_day', resetAtMs: RESET_MS, message: "You've hit your weekly limit · resets 12pm (Europe/Madrid)" });

function reset(): void {
    queue().autoSendEnabled = false;
    for (const i of [...queue().items]) { queue().remove(i.id); }
    turns.length = 0;
    (queue() as Json)._profileLimits.clear();
}
async function enqueue(text: string, profile: string, extra: Record<string, unknown> = {}): Promise<QueuedPrompt> {
    return queue().enqueue({ originalText: text, transport: 'anthropic', anthropicProfileId: profile, deferSend: true, initialStatus: 'pending', ...extra } as never);
}
/** Start `text` on `profile` and fail its turn with `err`: the item as the stop left it. */
async function stopped(text: string, profile: string, err: Error): Promise<QueuedPrompt> {
    reset();
    const item = await enqueue(text, profile);
    queue().autoSendEnabled = true;
    await waitForQueue(() => turns.length >= 1, { what: `the turn of "${text}"` });
    turns[0].fail(err);
    await waitForQueue(() => live(item.id).status !== 'sending', { what: 'the stop' });
    return live(item.id);
}
/** An item parked by hand for `profile`'s limit (as an entry file may hold it; `profile` undefined: no profile recorded). */
async function parked(text: string, profile: string | undefined, run?: string): Promise<QueuedPrompt> {
    const item = await enqueue(text, profile ?? 'sdk', run ? { run } : {});
    const it = live(item.id);
    Object.assign(it, { status: 'waiting', waitingUntil: new Date(Date.now() + 3_600_000).toISOString(), waitingResetLabel: '15:00', ...(profile ? { waitingProfileId: profile, waitingLimitType: 'seven_day' } : {}) });
    return it;
}

describe('a subscription limit stops the item (rmcfollow9)', () => {
    test('setup', () => { queue().autoSendEnabled = false; queue().setDefaultTransport('anthropic', 'sdk'); });

    test('SLQ-1: the event\'s limit parks the item for its profile until the reset plus the skew', async () => {
        const item = await stopped('task one', 'sdk', weekly());
        assert.equal(item.status, 'waiting');
        assert.equal(item.waitingUntil, new Date(RESET_MS + RATE_LIMIT_RESET_SKEW_MS).toISOString());
        assert.deepEqual([item.waitingProfileId, item.waitingLimitType, item.resumeAfterLimit], ['sdk', 'seven_day', true]);
        const mark = item.subscriptionLimit!;
        assert.deepEqual([mark.profileId, mark.profileName, mark.limitType, mark.resetsAt, mark.suggestedProfileId], ['sdk', 'Plan A', 'seven_day', new Date(RESET_MS).toISOString(), 'sdk2']);
        assert.match(mark.message, /weekly limit/);
        assert.match(item.warning?.message ?? '', /^Subscription weekly limit of profile "Plan A" reached — resumes at .* \(the reset .* plus 2 min\), or Continue on profile$/);
        assert.equal(queue().autoSendEnabled, true, 'the run is not paused');
        assert.equal(turns.length, 1, 'no turn sleeps or retries');
    });

    test('SLQ-2: the text case — the reset parsed', async () => {
        const item = await stopped('task two', 'sdk', new Error("Agent SDK failed: rate_limit — You've hit your weekly limit · resets 12pm (Europe/Madrid) (Claude Code process exited with code 1)"));
        assert.equal(item.status, 'waiting');
        assert.equal(item.subscriptionLimit?.limitType, 'seven_day');
        assert.match(item.subscriptionLimit?.resetLabel ?? '', /12:00 PM/);
        assert.ok(Date.parse(item.waitingUntil!) > Date.now(), 'until the next 12pm in Madrid plus the skew');
        assert.equal(item.subscriptionLimit?.message, "You've hit your weekly limit · resets 12pm (Europe/Madrid)");
    });

    test('SLQ-3: a five_hour limit', async () => {
        const item = await stopped('task three', 'sdk', new SubscriptionLimitError({ limitType: 'five_hour', resetAtMs: Date.now() + 600_000, message: "You've hit your limit" }));
        assert.deepEqual([item.status, item.subscriptionLimit?.limitType, item.waitingLimitType], ['waiting', 'five_hour', 'five_hour']);
        assert.match(item.warning?.message ?? '', /5-hour limit/);
    });

    test('SLQ-4: a profile that switches by itself continues on its fallback at once', async () => {
        reset();
        const item = await enqueue('task four', 'auto');
        queue().autoSendEnabled = true;
        await waitForQueue(() => turns.length >= 1, { what: 'the turn of "task four"' });
        turns[0].fail(weekly());
        await waitForQueue(() => turns.length >= 2, { what: 'the stage on the fallback' });
        assert.equal(turns[1].profile, 'sdk2');
        assert.match(turns[1].text, /task four/, 'the out-of-budget prompt carries the original prompt');
        assert.notEqual(turns[1].text, 'task four', 'sent as the out-of-budget prompt');
        assert.deepEqual(live(item.id).budgetFallback, { fromProfileId: 'auto', toProfileId: 'sdk2' });
        turns[1].end('done');
        await waitForQueue(() => live(item.id).status === 'sent', { what: 'the item done' });
        // Another item of the stopped profile runs on the fallback until the reset.
        const next = await enqueue('task four b', 'auto');
        // The run auto-paused once its lane was empty: on again.
        queue().autoSendEnabled = true;
        await waitForQueue(() => turns.length >= 3, { what: 'the next item' });
        assert.equal(turns[2].profile, 'sdk2');
        turns[2].end('done');
        await waitForQueue(() => live(next.id).status === 'sent', { what: 'the next item done' });
    });

    test('SLQ-5: Continue on profile by hand; Resume at reset', async () => {
        const item = await stopped('task five', 'sdk', weekly());
        assert.equal(queue().resumeAtReset(item.id), true);
        assert.equal(live(item.id).subscriptionLimit?.atReset, true, 'the choice kept');
        assert.equal(live(item.id).status, 'waiting', 'still parked');
        const continued = queue().continueOnProfile(item.id, 'sdk2');
        await waitForQueue(() => turns.length >= 2, { what: 'the stage on the picked profile' });
        assert.equal(turns[1].profile, 'sdk2');
        assert.match(turns[1].text, /task five/);
        assert.equal(live(item.id).status, 'sending');
        assert.equal(live(item.id).subscriptionLimit, undefined, 'the mark goes with the send');
        assert.equal(live(item.id).resumeAfterLimit, undefined);
        turns[1].end('done');
        await continued;
        await waitForQueue(() => live(item.id).status === 'sent', { what: 'done' });
    });

    test('SLQ-6: the timed resume at the reset plus the skew', async () => {
        const item = await stopped('task six', 'sdk', weekly());
        (queue() as Json)._profileLimits.clear();
        live(item.id).waitingUntil = new Date(Date.now() - 1000).toISOString();
        void (queue() as Json).runHealthCheck();
        await waitForQueue(() => turns.length >= 2, { what: 'the resumed stage' });
        assert.equal(turns[1].profile, 'sdk', 'the same profile');
        assert.ok(turns[1].text.startsWith(LIMIT_RESUME_NOTE), turns[1].text);
        assert.match(turns[1].text, /task six$/);
        turns[1].end('done');
        await waitForQueue(() => live(item.id).status === 'sent', { what: 'done' });
    });

    test('SLQ-7: a parked item of profile A holds A\'s items, not a send on B', async () => {
        reset();
        await parked('parked on A', 'sdk');
        const onA = await enqueue('other run on A', 'sdk', { run: 'r2' });
        const onB = await enqueue('on B', 'sdk2', { run: 'r3' });
        queue().autoSendEnabled = true;
        queue().setRunAutoSend('r2', true, 'test');
        queue().setRunAutoSend('r3', true, 'test');
        void (queue() as Json).runHealthCheck();
        await waitForQueue(() => turns.some((t) => t.text === 'on B'), { what: 'the send on B' });
        await settleQueue({ quietMs: 150 });
        assert.equal(turns.some((t) => t.text === 'other run on A'), false, 'A\'s item waits');
        assert.equal(live(onA.id).status, 'pending');
        turns.find((t) => t.text === 'on B')!.end('done');
        await waitForQueue(() => live(onB.id).status === 'sent', { what: 'B done' });
    });

    test('SLQ-8: a turn that succeeds on A releases A\'s parked items; B\'s stay', async () => {
        reset();
        const a1 = await parked('parked A1', 'sdk', 'r4');
        const b1 = await parked('parked B1', 'sdk2', 'r5');
        const runner = await enqueue('succeeds on A', 'sdk', { run: 'r6' });
        queue().setRunAutoSend('r6', true, 'test');
        // A's limit no longer holds the profile in memory: an account switched behind it.
        (queue() as Json)._profileLimits.clear();
        live(a1.id).waitingProfileId = 'sdk';
        // The runner would be held by A1's park: let it through as a turn that the user started by hand.
        void queue().sendNow(runner.id);
        await waitForQueue(() => turns.some((t) => t.text === 'succeeds on A'), { what: 'the turn on A' });
        turns.find((t) => t.text === 'succeeds on A')!.end('ok');
        await waitForQueue(() => live(a1.id).status !== 'waiting', { what: 'A1 released' });
        assert.notEqual(live(a1.id).status, 'waiting');
        assert.equal(live(a1.id).waitingProfileId, undefined);
        assert.equal(live(b1.id).status, 'waiting', 'B\'s parked item stays');
    });

    test('SLQ-9: Retry all waiting releases a run\'s parked items in their order', async () => {
        reset();
        const first = await parked('first', 'sdk', 'r7');
        const legacy = await parked('legacy', undefined, 'r7');
        const third = await parked('third', 'sdk2', 'r7');
        const elsewhere = await parked('elsewhere', 'sdk', 'r8');
        assert.equal(live(legacy.id).waitingProfileId, undefined, 'an entry without the profile');
        const released = await queue().retryAllWaiting({ run: 'r7' });
        assert.deepEqual(released, [first.id, legacy.id, third.id], 'in their order');
        for (const id of released) { assert.notEqual(live(id).status, 'waiting'); }
        assert.equal(live(elsewhere.id).status, 'waiting', 'another run\'s stays');
        // Through the tool: of a profile, in every run.
        const viaTool = JSON.parse(await resendQueueItemImpl(livePromptQueueAccess, { allWaiting: true, profileId: 'sdk' }));
        assert.deepEqual(viaTool.released, [elsewhere.id]);
        assert.equal(JSON.parse(await resendQueueItemImpl(livePromptQueueAccess, { allWaiting: true })).count, 0, 'nothing left');
        await settleQueue({ quietMs: 50 });
        for (const t of turns) { t.end('done'); }
    });

    test('SLQ-10: a stop continued by a resend sends its stage once (out of credit too)', async () => {
        reset();
        const item = await enqueue('task ten', 'sdk');
        queue().autoSendEnabled = true;
        await waitForQueue(() => turns.length >= 1, { what: 'the turn' });
        turns[0].fail(new Error('400 invalid_request_error: Your credit balance is too low to access the Anthropic API.'));
        await waitForQueue(() => live(item.id).status === 'error', { what: 'the stop' });
        const continued = queue().continueOnProfile(item.id, 'sdk2');
        await waitForQueue(() => turns.length >= 2, { what: 'the stage on the other profile' });
        turns[1].end('done');
        await continued;
        await settleQueue({ quietMs: 150 });
        assert.equal(live(item.id).status, 'sent');
        assert.equal(turns.length, 2, 'not sent a second time after the resend');
    });
});
