/**
 * Tool-impl tests for `prompt-queue-tools.ts` — the 14 queue tools.
 *
 * Strategy: an in-memory `PromptQueueAccess` fake that mirrors the
 * production semantics around id generation (`q-N` monotonic),
 * status transitions, pre-prompt/follow-up array ordering, and the
 * `sendQueuedPrompt` vs `resendLastPrompt` distinction.
 *
 * Coverage entry #18 four-row checklist:
 *
 *   a) Description clarity — verified in the impl file; the
 *      conceptual model (pre/main/follow-ups), status enum, transport
 *      routing, and sendQueuedPrompt as the one way to send are all
 *      documented up front.
 *   b) Ambiguities — covered:
 *        - id resolution (by queueItemId)
 *        - status enum (5 values: staged / pending / sending / sent /
 *          error; only staged↔pending settable manually)
 *        - resendQueueItem semantics (reuses id, replays last stage,
 *          NOT a new item)
 *        - the one transport (anthropic) + per-stage profile overrides
 *   c) Round-trip every operation against the in-memory fake.
 *   d) Timing — every tool gets a `withTiming('tomAi_*:typical', …)`
 *      assertion for audit coverage.
 */

import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { withTiming } from './_timing.js';
import { todoQueueItemSpec } from '../../utils/todoQueueItems.js';
import {
    ADD_QUEUE_ITEM_TOOL,
    UPDATE_QUEUE_ITEM_TOOL,
    addQueueFollowUpImpl,
    addQueueItemImpl,
    addQueuePrePromptImpl,
    listQueueImpl,
    removeQueueFollowUpImpl,
    removeQueueItemImpl,
    removeQueuePrePromptImpl,
    RESEND_QUEUE_ITEM_TOOL,
    resendQueueItemImpl,
    sendQueuedPromptImpl,
    setQueueItemStatusImpl,
    updateQueueFollowUpImpl,
    updateQueueItemImpl,
    updateQueuePrePromptImpl,
    QUEUE_ITEM_SNAPSHOT_FIELDS,
    projectQueueItem,
    type EnqueueInput,
    type FollowUpItem,
    type FollowUpSpec,
    type PrePromptSpec,
    type PromptQueueAccess,
    type QueueItemSnapshot,
} from '../prompt-queue-tools.js';

// ===========================================================================
// In-memory fake
// ===========================================================================

interface FakeAccess extends PromptQueueAccess {
    _items: QueueItemSnapshot[];
    /** Test helper: the item as if the queue had dispatched it and the answer came back. */
    _dispatch(id: string): void;
    _nextSeq: number;
    _nextFollowUpSeq: number;
    _autoSendEnabled: boolean;
}

function makeAccess(): FakeAccess {
    const items: QueueItemSnapshot[] = [];
    let nextSeq = 1;
    let nextFollowUpSeq = 1;
    let autoSendEnabled = true;
    const access: FakeAccess = {
        _items: items,
        get _nextSeq() { return nextSeq; },
        set _nextSeq(v: number) { nextSeq = v; },
        get _nextFollowUpSeq() { return nextFollowUpSeq; },
        set _nextFollowUpSeq(v: number) { nextFollowUpSeq = v; },
        get _autoSendEnabled() { return autoSendEnabled; },
        set _autoSendEnabled(v: boolean) { autoSendEnabled = v; },

        items() { return items.map((i) => structuredClone(i)); },
        autoSendEnabled() { return autoSendEnabled; },
        pendingCount() { return items.filter((i) => i.status === 'pending').length; },

        getById(id) {
            const i = items.find((x) => x.id === id);
            return i ? structuredClone(i) : undefined;
        },

        async enqueue(input: EnqueueInput): Promise<QueueItemSnapshot> {
            const id = `q-${nextSeq++}`;
            const item: QueueItemSnapshot = {
                id,
                // As PromptQueueManager.enqueue: the status asked for, else pending.
                status: input.initialStatus ?? 'pending',
                originalText: input.originalText,
                template: input.template,
                createdAt: Date.now(),
                repeatCount: input.repeatCount,
                repeatPrefix: input.repeatPrefix,
                repeatSuffix: input.repeatSuffix,
                templateRepeatCount: input.templateRepeatCount,
                transport: input.transport ?? 'anthropic',
                anthropicProfileId: input.anthropicProfileId,
                anthropicConfigId: input.anthropicConfigId,
                ...(typeof input.session === 'string' || input.session === undefined
                    ? { session: input.session || undefined }
                    : (({ name, ...rest }) => ({ session: name, sessionCreate: rest }))(input.session)),
                ...(input.queuedBy ? { queuedBy: { ...input.queuedBy } } : {}),
                prePrompts: (input.prePrompts ?? []).map((p) => ({ ...p })),
                followUps: (input.followUps ?? []).map((f) => ({
                    ...f,
                    id: `f-${nextFollowUpSeq++}`,
                })),
                followUpIndex: 0,
            };
            const position = typeof input.position === 'number' && input.position >= 0 ? input.position : items.length;
            items.splice(position, 0, item);
            return structuredClone(item);
        },

        remove(id) {
            const idx = items.findIndex((i) => i.id === id);
            if (idx >= 0) { items.splice(idx, 1); }
        },

        setStatus(id, status) {
            const i = items.find((x) => x.id === id);
            if (!i || (i.status !== 'staged' && i.status !== 'pending')) { return false; }
            i.status = status;
            return true;
        },

        async updateText(id, text) {
            const i = items.find((x) => x.id === id);
            if (i) { i.originalText = text; }
        },
        async updateItemTemplate(id, opts) {
            const i = items.find((x) => x.id === id);
            if (!i) { return; }
            if (opts.template !== undefined) { i.template = opts.template; }
        },
        updateItemRepetition(id, opts) {
            const i = items.find((x) => x.id === id);
            if (!i) { return; }
            if (opts.repeatCount !== undefined) { i.repeatCount = opts.repeatCount; }
            if (opts.repeatPrefix !== undefined) { i.repeatPrefix = opts.repeatPrefix; }
            if (opts.repeatSuffix !== undefined) { i.repeatSuffix = opts.repeatSuffix; }
            if (opts.templateRepeatCount !== undefined) { i.templateRepeatCount = opts.templateRepeatCount; }
        },
        updateItemTransport(id, opts) {
            const i = items.find((x) => x.id === id);
            if (!i) { return; }
            if (opts.transport !== undefined) { i.transport = opts.transport; }
            if (opts.anthropicProfileId !== undefined) { i.anthropicProfileId = opts.anthropicProfileId; }
            if (opts.anthropicConfigId !== undefined) { i.anthropicConfigId = opts.anthropicConfigId; }
        },
        updateItemSession(id, session) {
            const i = items.find((x) => x.id === id);
            if (!i || (i.status !== 'staged' && i.status !== 'pending')) { return false; }
            if (typeof session === 'string') {
                i.session = session || undefined;
                i.sessionCreate = undefined;
            } else {
                const { name, ...rest } = session;
                i.session = name;
                i.sessionCreate = rest;
            }
            return true;
        },

        addPrePrompt(id, text, template, opts) {
            const i = items.find((x) => x.id === id);
            if (!i || (i.status !== 'staged' && i.status !== 'pending')) { return false; }
            if (!i.prePrompts) { i.prePrompts = []; }
            i.prePrompts.push({ text, template, ...(opts ?? {}) });
            return true;
        },
        updatePrePrompt(id, index, opts) {
            const i = items.find((x) => x.id === id);
            if (!i || !i.prePrompts || index < 0 || index >= i.prePrompts.length) { return false; }
            if (i.status !== 'staged' && i.status !== 'pending') { return false; }
            const pp = i.prePrompts[index] as PrePromptSpec;
            for (const [k, v] of Object.entries(opts)) {
                if (v !== undefined) { (pp as unknown as Record<string, unknown>)[k] = v; }
            }
            return true;
        },
        removePrePrompt(id, index) {
            const i = items.find((x) => x.id === id);
            if (!i || !i.prePrompts || index < 0 || index >= i.prePrompts.length) { return false; }
            i.prePrompts.splice(index, 1);
            return true;
        },

        addFollowUpPrompt(id, opts) {
            const i = items.find((x) => x.id === id);
            if (!i) { return undefined; }
            if (!i.followUps) { i.followUps = []; }
            const follow: FollowUpItem = {
                id: `f-${nextFollowUpSeq++}`,
                ...(opts as Omit<FollowUpSpec, 'repeatCount'>),
            } as FollowUpItem;
            i.followUps.push(follow);
            return structuredClone(follow);
        },
        updateFollowUpPrompt(id, fuId, opts) {
            const i = items.find((x) => x.id === id);
            if (!i || !i.followUps) { return false; }
            const fu = i.followUps.find((f) => f.id === fuId);
            if (!fu) { return false; }
            for (const [k, v] of Object.entries(opts)) {
                if (v !== undefined) { (fu as unknown as Record<string, unknown>)[k] = v; }
            }
            return true;
        },
        removeFollowUpPrompt(id, fuId) {
            const i = items.find((x) => x.id === id);
            if (!i || !i.followUps) { return false; }
            const idx = i.followUps.findIndex((f) => f.id === fuId);
            if (idx < 0) { return false; }
            i.followUps.splice(idx, 1);
            return true;
        },

        async sendQueuedPrompt(selector) {
            // Match by id, else any pending
            let i: QueueItemSnapshot | undefined;
            if (selector.id) {
                i = items.find((x) => x.id === selector.id && (x.status === 'staged' || x.status === 'pending'));
            } else {
                i = items.find((x) => x.status === 'pending');
            }
            if (!i) { return null; }
            // Manager-managed lifecycle entry: mark sending
            i.status = 'sending';
            return structuredClone(i);
        },
        _dispatch(id) {
            const i = items.find((x) => x.id === id);
            if (!i) { return; }
            // Immediate dispatch: mark sending → sent, record lastDispatched
            i.status = 'sending';
            i.lastDispatched = `main:${i.originalText}`;
            i.status = 'sent';
            i.sentAt = Date.now();
            i.answerText = `answer to ${i.originalText}`;
        },
        async resendLastPrompt(id) {
            const i = items.find((x) => x.id === id);
            if (!i) { return; }
            if (!i.lastDispatched) {
                throw new Error('No lastDispatched recorded — item has never been sent.');
            }
            // Re-runs the previous stage WITHOUT changing repeat counters
            i.status = 'sending';
            // Simulate the resend completing
            i.status = 'sent';
            delete i.outOfBudget;
        },
        // As PromptQueueManager.continueOnProfile: an unknown profile throws; the stage goes to the other profile.
        async continueOnProfile(id, profileId) {
            const i = items.find((x) => x.id === id);
            if (!i) { throw new Error(`Queue item ${id} not found`); }
            if (!i.lastDispatched) { throw new Error(`Queue item ${id} has no previously-dispatched prompt to continue`); }
            if (profileId !== 'opus-direct' && profileId !== 'sonnet-agent') { throw new Error(`There is no Anthropic profile "${profileId}"`); }
            continued.push([id, profileId]);
            i.budgetFallback = { fromProfileId: i.outOfBudget?.profileId ?? '', toProfileId: profileId };
            i.status = 'sending';
            delete i.outOfBudget;
        },
    };
    return access;
}
const continued: Array<[string, string]> = [];

let access: FakeAccess;
beforeEach(() => { access = makeAccess(); });

// ===========================================================================
// Add / list
// ===========================================================================

describe('addQueueItemImpl + listQueueImpl', () => {

    test('typical add: stages an item (deferSend default true), listQueue surfaces it', async () => {
        const addRaw = await withTiming('tomAi_addQueueItem:typical', () =>
            addQueueItemImpl(access, { text: 'do the thing' }));
        const addR = JSON.parse(addRaw);
        assert.equal(addR.ok, true);
        assert.equal(addR.id, 'q-1');
        assert.equal(addR.status, 'staged');
        assert.equal(addR.queueLength, 1);

        const listRaw = await withTiming('tomAi_listQueue:typical', () =>
            listQueueImpl(access, {}));
        const listR = JSON.parse(listRaw);
        assert.equal(listR.ok, true);
        assert.equal(listR.totalCount, 1);
        assert.equal(listR.items[0].id, 'q-1');
        assert.equal(listR.items[0].status, 'staged');
        assert.equal(listR.items[0].transport, 'anthropic');
    });

    test('a todo prefix ending in a digit is refused; digits inside a prefix are fine', async () => {
        const bad = JSON.parse(await addQueueItemImpl(access, { text: 'walk', repeatCount: 'p2s2ss3*' }));
        assert.equal(bad.ok, false);
        assert.equal(bad.code, 'invalidTodoPrefix');
        assert.match(bad.error, /ends in a digit/);
        assert.equal(access._items.length, 0, 'nothing was queued');
        const badFollow = JSON.parse(await addQueueItemImpl(access, { text: 'walk', followUps: [{ text: 'x', repeatCount: 'a1*' }] } as never));
        assert.equal(badFollow.code, 'invalidTodoPrefix');
        const good = JSON.parse(await addQueueItemImpl(access, { text: 'walk', repeatCount: 'p2s2ss3-*' }));
        assert.equal(good.ok, true);
        const upd = JSON.parse(await updateQueueItemImpl(access, { queueItemId: good.id, repeatCount: 'x9*' }));
        assert.equal(upd.code, 'invalidTodoPrefix');
    });

    test('an agent queuing a todo iteration learns how its text names the picked todo', () => {
        const doc = (ADD_QUEUE_ITEM_TOOL.inputSchema.properties as Record<string, { description?: string }>).repeatCount.description ?? '';
        for (const placeholder of ['${repeatTodoId}', '${repeatTodoTitle}', '${repeatNumber}']) {
            assert.ok(doc.includes(placeholder), `repeatCount names ${placeholder}`);
        }
    });

    test('an item names its Agent SDK session; updating it, and listing shows it', async () => {
        const added = JSON.parse(await addQueueItemImpl(access, { text: 'step', transport: 'anthropic', session: 'per-todo' }));
        assert.equal(added.ok, true);
        assert.equal(access._items[0].session, 'per-todo');
        assert.equal(JSON.parse(await listQueueImpl(access, {})).items[0].session, 'per-todo');
        const upd = JSON.parse(await updateQueueItemImpl(access, { queueItemId: added.id, session: '' }));
        assert.equal(upd.ok, true);
        assert.equal(access._items[0].session, undefined, 'back to the queue default');

        const spec = JSON.parse(await addQueueItemImpl(access, {
            text: 'walk', transport: 'anthropic', session: { name: 'walk', basedOn: 'prep', mode: 'per-iteration', profile: 'opus' },
        }));
        assert.equal(spec.ok, true, JSON.stringify(spec));
        const listed = JSON.parse(await listQueueImpl(access, {})).items.find((x: { id: string }) => x.id === spec.id);
        assert.deepEqual([listed.session, listed.sessionSpec], ['walk', { name: 'walk', basedOn: 'prep', mode: 'per-iteration', profile: 'opus' }],
            'a spec is kept, to create the session at dispatch');
        for (const bad of [{ name: 'x', mode: 'sometimes' }, { name: 'x', extra: 1 }, { basedOn: 'prep' }, 'not a name!', { name: 'x', basedOn: 'x' }]) {
            const r = JSON.parse(await addQueueItemImpl(access, { text: 't', session: bad as never }));
            assert.deepEqual([r.ok, r.code], [false, 'invalidSession'], JSON.stringify(bad));
        }
        const badUpdate = JSON.parse(await updateQueueItemImpl(access, { queueItemId: spec.id, session: { name: 'y', mode: 'never' } }));
        assert.deepEqual([badUpdate.ok, badUpdate.code], [false, 'invalidSession']);
        const okUpdate = JSON.parse(await updateQueueItemImpl(access, { queueItemId: spec.id, session: { name: 'y', mode: 'per-prompt' } }));
        assert.equal(okUpdate.ok, true);
    });

    test('the calling agent is recorded as who queued the item (vscimpb146)', async () => {
        access.callerQueuedBy = () => ({ quest: 'q1', run: 'chg2', session: 'lead' });
        const added = JSON.parse(await addQueueItemImpl(access, { text: 'by an agent' }));
        assert.deepEqual((access.getById(added.id) as { queuedBy?: unknown }).queuedBy, { quest: 'q1', run: 'chg2', session: 'lead' });
        access.callerQueuedBy = () => undefined;
        const plain = JSON.parse(await addQueueItemImpl(access, { text: 'nobody known' }));
        assert.equal((access.getById(plain.id) as { queuedBy?: unknown }).queuedBy, undefined);
    });

    test('add with deferSend: false → pending; pendingCount reflects it', async () => {
        await addQueueItemImpl(access, { text: 'pending now', deferSend: false });
        const list = JSON.parse(await listQueueImpl(access, {}));
        assert.equal(list.pendingCount, 1);
        assert.equal(list.items[0].status, 'pending');
    });

    test('listQueue excludes sent items by default; includeSent surfaces them', async () => {
        const added = JSON.parse(await addQueueItemImpl(access, { text: 'a' }));
        access._dispatch(added.id);
        const defaultList = JSON.parse(await listQueueImpl(access, {}));
        assert.equal(defaultList.totalCount, 0, 'sent items hidden by default');
        const fullList = JSON.parse(await listQueueImpl(access, { includeSent: true }));
        assert.equal(fullList.totalCount, 1);
        assert.equal(fullList.items[0].status, 'sent');
    });

    test('add with prePrompts + followUps in one call', async () => {
        const r = JSON.parse(await addQueueItemImpl(access, {
            text: 'main',
            prePrompts: [{ text: 'setup A' }, { text: 'setup B' }],
            followUps: [{ text: 'follow 1' }, { text: 'follow 2' }],
        }));
        assert.equal(r.prePromptCount, 2);
        assert.equal(r.followUpCount, 2);
    });

    test('add with transport: anthropic propagates the routing fields', async () => {
        const r = JSON.parse(await addQueueItemImpl(access, {
            text: 'remote', transport: 'anthropic', anthropicProfileId: 'p1', anthropicConfigId: 'c1',
        }));
        const item = access._items.find((i) => i.id === r.id)!;
        assert.equal(item.transport, 'anthropic');
        assert.equal(item.anthropicProfileId, 'p1');
        assert.equal(item.anthropicConfigId, 'c1');
    });

    test('empty text → instructive error, no item added', async () => {
        const r = JSON.parse(await addQueueItemImpl(access, { text: '   ' }));
        assert.match(r.error, /`text` is required/);
        assert.equal(access._items.length, 0);
    });
});

// ===========================================================================
// sendQueuedPrompt and resendQueueItem (checklist b)
// ===========================================================================

describe('send variants — the key distinction', () => {

    test('sendQueuedPrompt → manager run loop (status: sending)', async () => {
        const added = JSON.parse(await addQueueItemImpl(access, { text: 'lifecycle', deferSend: false }));
        const raw = await withTiming('tomAi_sendQueuedPrompt:typical', () =>
            sendQueuedPromptImpl(access, { queueItemId: added.id }));
        const r = JSON.parse(raw);
        assert.equal(r.ok, true);
        assert.equal(r.id, 'q-1');
        assert.equal(r.status, 'sending', 'manager run-loop entry → status sending');
        assert.equal('requestId' in r, false, 'no request id: an item is named by its queueItemId');
    });

    test('sendQueuedPrompt no-match → error pointing at how to select', async () => {
        const r = JSON.parse(await sendQueuedPromptImpl(access, { queueItemId: 'q-nope' }));
        assert.match(r.error, /No pending queued prompt matched/);
        assert.match(r.error, /Provide the queueItemId of a staged or pending item/);
    });

    test('resendQueueItem REUSES the same id, replays last stage', async () => {
        const added = JSON.parse(await addQueueItemImpl(access, { text: 'send and resend' }));
        access._dispatch(added.id);
        const raw = await withTiming('tomAi_resendQueueItem:typical', () =>
            resendQueueItemImpl(access, { queueItemId: added.id }));
        const r = JSON.parse(raw);
        assert.equal(r.ok, true);
        assert.equal(r.id, added.id, 'resend reuses the SAME id (not a new item)');
        assert.match(r.lastDispatched, /^main:/);
        // Still just ONE item in the queue (resend ≠ add new)
        assert.equal(access._items.length, 1);
    });

    test('resendQueueItem on an item stopped for lack of credit: the answer says so; profileId continues elsewhere', async () => {
        const stop = { profileId: 'opus-agent', profileName: 'Opus (agent)', session: 'walk', message: 'Your credit balance is too low', at: '2026-11-10T02:00:00Z', suggestedProfileId: 'sonnet-agent' };
        const added = JSON.parse(await addQueueItemImpl(access, { text: 'stopped' }));
        access._dispatch(added.id);
        const item = access._items.find((i) => i.id === added.id)!;
        item.status = 'error';
        item.outOfBudget = { ...stop };
        // Without profileId: the same profile again, and the answer says what stopped and how to go elsewhere.
        const same = JSON.parse(await resendQueueItemImpl(access, { queueItemId: added.id }));
        assert.equal(same.ok, true);
        assert.deepEqual(same.outOfBudget, stop);
        assert.match(same.note, /stopped for lack of credit on Opus \(agent\): this resend replays it on the same profile[\s\S]*Pass `profileId` to continue on another profile \(its fallback: sonnet-agent\)/);
        assert.equal(same.continuedOn, undefined);
        // With profileId: continueOnProfile, the fallback recorded.
        item.status = 'error';
        item.outOfBudget = { ...stop };
        continued.length = 0;
        const raw = await withTiming('tomAi_resendQueueItem:continue-on-profile', () => resendQueueItemImpl(access, { queueItemId: added.id, profileId: ' sonnet-agent ' }));
        const r = JSON.parse(raw);
        assert.equal(r.ok, true, raw);
        assert.deepEqual(continued, [[added.id, 'sonnet-agent']], 'PromptQueueManager.continueOnProfile, the profile trimmed');
        assert.deepEqual([r.continuedOn, r.budgetFallback, r.status], ['sonnet-agent', { fromProfileId: 'opus-agent', toProfileId: 'sonnet-agent' }, 'sending']);
        assert.match(r.note, /continues on sonnet-agent with the out-of-budget prompt, and its later stages run there too/);
        // An unknown profile is refused by the manager; a window without the call refuses it plainly.
        assert.match(JSON.parse(await resendQueueItemImpl(access, { queueItemId: added.id, profileId: 'nope' })).error, /There is no Anthropic profile "nope"/);
        const bare = { ...access, continueOnProfile: undefined };
        assert.match(JSON.parse(await resendQueueItemImpl(bare as never, { queueItemId: added.id, profileId: 'sonnet-agent' })).error, /not available here/);
        // An item that did not stop for credit: no note.
        const plain = JSON.parse(await addQueueItemImpl(access, { text: 'plain' }));
        access._dispatch(plain.id);
        const p = JSON.parse(await resendQueueItemImpl(access, { queueItemId: plain.id }));
        assert.deepEqual([p.outOfBudget, p.note], [undefined, undefined]);
        // The live access goes to the manager's continueOnProfile; the schema and description name it.
        const live = readFileSync(join(__dirname, '..', '..', '..', 'src', 'tools', 'chat-enhancement-tools.ts'), 'utf8');
        assert.match(live, /async continueOnProfile\(id, profileId\) \{ await \(await getQueueManager\(\)\)\.continueOnProfile\(id, profileId\); \}/);
        assert.ok((RESEND_QUEUE_ITEM_TOOL.inputSchema as { properties: Record<string, unknown> }).properties.profileId);
        assert.match(RESEND_QUEUE_ITEM_TOOL.description, /pass `profileId` to continue it on another Anthropic profile/);
        // tomAi_listQueue shows the mark too (the snapshot carries it).
        assert.ok(QUEUE_ITEM_SNAPSHOT_FIELDS.includes('outOfBudget') && QUEUE_ITEM_SNAPSHOT_FIELDS.includes('budgetFallback'));
    });

    test('resendQueueItem on never-sent item surfaces the underlying error', async () => {
        const added = JSON.parse(await addQueueItemImpl(access, { text: 'unsent' }));
        const r = JSON.parse(await resendQueueItemImpl(access, { queueItemId: added.id }));
        assert.match(r.error, /No lastDispatched/);
    });
});

// ===========================================================================
// setQueueItemStatus
// ===========================================================================

describe('setQueueItemStatusImpl', () => {

    test('staged → pending and back', async () => {
        const added = JSON.parse(await addQueueItemImpl(access, { text: 'x' }));
        const r1 = JSON.parse(await withTiming('tomAi_setQueueItemStatus:typical', () =>
            setQueueItemStatusImpl(access, { queueItemId: added.id, status: 'pending' })));
        assert.equal(r1.ok, true);
        assert.equal(access._items[0].status, 'pending');
        await setQueueItemStatusImpl(access, { queueItemId: added.id, status: 'staged' });
        assert.equal(access._items[0].status, 'staged');
    });

    test('cannot set status on a sent item (state machine refusal)', async () => {
        const added = JSON.parse(await addQueueItemImpl(access, { text: 'x' }));
        access._dispatch(added.id);
        const r = JSON.parse(await setQueueItemStatusImpl(access, { queueItemId: added.id, status: 'staged' }));
        assert.match(r.error, /Unable to set status/);
    });

    test('missing fields rejected', async () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const r = JSON.parse(await setQueueItemStatusImpl(access, {} as any));
        assert.match(r.error, /`queueItemId` and `status` are both required/);
    });
});

// ===========================================================================
// updateQueueItem
// ===========================================================================

describe('updateQueueItemImpl', () => {

    test('typical update: text + template + repeat + transport in one call', async () => {
        const added = JSON.parse(await addQueueItemImpl(access, { text: 'original' }));
        const raw = await withTiming('tomAi_updateQueueItem:typical', () =>
            updateQueueItemImpl(access, {
                queueItemId: added.id,
                text: 'updated',
                template: 'mytemplate',
                repeatCount: 3,
                repeatPrefix: 'P',
                repeatSuffix: 'S',
                transport: 'anthropic',
                anthropicProfileId: 'p1',
            }));
        const r = JSON.parse(raw);
        assert.equal(r.ok, true);
        const stored = access._items.find((i) => i.id === added.id)!;
        assert.equal(stored.originalText, 'updated');
        assert.equal(stored.template, 'mytemplate');
        assert.equal(stored.repeatCount, 3);
        assert.deepEqual([stored.repeatPrefix, stored.repeatSuffix], ['P', 'S']);
        assert.equal(stored.transport, 'anthropic');
        assert.equal(stored.anthropicProfileId, 'p1');
    });

    test('unknown id → structured error', async () => {
        const r = JSON.parse(await updateQueueItemImpl(access, { queueItemId: 'q-nope', text: 'x' }));
        assert.match(r.error, /not found/);
    });
});

// ===========================================================================
// removeQueueItem
// ===========================================================================

describe('removeQueueItemImpl', () => {

    test('typical remove drops the item from the queue', async () => {
        const added = JSON.parse(await addQueueItemImpl(access, { text: 'gone' }));
        const raw = await withTiming('tomAi_removeQueueItem:typical', () =>
            removeQueueItemImpl(access, { queueItemId: added.id }));
        const r = JSON.parse(raw);
        assert.equal(r.ok, true);
        assert.equal(r.deletedId, added.id);
        assert.equal(access._items.length, 0);
    });

    test('remove of unknown id is idempotent (no error)', async () => {
        const r = JSON.parse(await removeQueueItemImpl(access, { queueItemId: 'q-nope' }));
        assert.equal(r.ok, true);
    });

    test('missing field → instructive error', async () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const r = JSON.parse(await removeQueueItemImpl(access, {} as any));
        assert.match(r.error, /`queueItemId` is required/);
    });
});

// ===========================================================================
// Pre-prompt suite (add / update / remove)
// ===========================================================================

describe('pre-prompt tools', () => {

    test('add → update by index → remove — round-trip', async () => {
        const added = JSON.parse(await addQueueItemImpl(access, { text: 'main' }));

        // add
        const addRaw = await withTiming('tomAi_addQueuePrePrompt:typical', () =>
            addQueuePrePromptImpl(access, { queueItemId: added.id, text: 'setup', template: 'tmpl' }));
        let r = JSON.parse(addRaw);
        assert.equal(r.ok, true);
        assert.equal(r.prePromptCount, 1);

        // update by index 0
        const updRaw = await withTiming('tomAi_updateQueuePrePrompt:typical', () =>
            updateQueuePrePromptImpl(access, {
                queueItemId: added.id, index: 0,
                text: 'updated setup', repeatCount: 2,
            }));
        r = JSON.parse(updRaw);
        assert.equal(r.ok, true);
        const stored = access._items[0].prePrompts![0] as PrePromptSpec;
        assert.equal(stored.text, 'updated setup');
        assert.equal(stored.repeatCount, 2);

        // remove
        const rmRaw = await withTiming('tomAi_removeQueuePrePrompt:typical', () =>
            removeQueuePrePromptImpl(access, { queueItemId: added.id, index: 0 }));
        r = JSON.parse(rmRaw);
        assert.equal(r.ok, true);
        assert.equal(access._items[0].prePrompts!.length, 0);
    });

    test('update out-of-range index rejected', async () => {
        const added = JSON.parse(await addQueueItemImpl(access, { text: 'main' }));
        await addQueuePrePromptImpl(access, { queueItemId: added.id, text: 'only' });
        const r = JSON.parse(await updateQueuePrePromptImpl(access, {
            queueItemId: added.id, index: 99, text: 'x',
        }));
        assert.match(r.error, /Could not update pre-prompt/);
    });

    test('add on unknown item rejected', async () => {
        const r = JSON.parse(await addQueuePrePromptImpl(access, { queueItemId: 'q-nope', text: 'x' }));
        assert.match(r.error, /Could not add pre-prompt/);
    });
});

// ===========================================================================
// Follow-up suite (add / update / remove)
// ===========================================================================

describe('follow-up tools', () => {

    test('add → update by id → remove — round-trip (id-based, not index)', async () => {
        const added = JSON.parse(await addQueueItemImpl(access, { text: 'main' }));

        // add — note that the manager takes `repeatCount` via an internal updateFollowUp call
        const addRaw = await withTiming('tomAi_addQueueFollowUp:typical', () =>
            addQueueFollowUpImpl(access, {
                queueItemId: added.id,
                text: 'follow-1',
                repeatCount: 2,
            }));
        let r = JSON.parse(addRaw);
        assert.equal(r.ok, true);
        const fuId = r.followUpId;
        assert.match(fuId, /^f-/);
        const storedFu = access._items[0].followUps![0] as FollowUpItem;
        // updateFollowUp was called internally so repeatCount is present
        assert.equal((storedFu as unknown as { repeatCount: number }).repeatCount, 2);

        // update by id (not index)
        const updRaw = await withTiming('tomAi_updateQueueFollowUp:typical', () =>
            updateQueueFollowUpImpl(access, {
                queueItemId: added.id, followUpId: fuId,
                text: 'follow-1-updated', repeatCount: 5,
            }));
        r = JSON.parse(updRaw);
        assert.equal(r.ok, true);
        assert.equal((storedFu as unknown as { originalText: string }).originalText, 'follow-1-updated');
        assert.equal((storedFu as unknown as { repeatCount: number }).repeatCount, 5);

        // remove
        const rmRaw = await withTiming('tomAi_removeQueueFollowUp:typical', () =>
            removeQueueFollowUpImpl(access, { queueItemId: added.id, followUpId: fuId }));
        r = JSON.parse(rmRaw);
        assert.equal(r.ok, true);
        assert.equal(access._items[0].followUps!.length, 0);
    });

    test('add with no item-matching selector → error', async () => {
        const r = JSON.parse(await addQueueFollowUpImpl(access, {
            queueItemId: 'q-nope', text: 'x',
        }));
        assert.match(r.error, /Queue item not found/);
    });

    test('update of unknown follow-up id → error', async () => {
        const added = JSON.parse(await addQueueItemImpl(access, { text: 'x' }));
        const r = JSON.parse(await updateQueueFollowUpImpl(access, {
            queueItemId: added.id, followUpId: 'f-nope', text: 'y',
        }));
        assert.match(r.error, /not found/);
    });

    test('remove of unknown follow-up id → error', async () => {
        const added = JSON.parse(await addQueueItemImpl(access, { text: 'x' }));
        const r = JSON.parse(await removeQueueFollowUpImpl(access, {
            queueItemId: added.id, followUpId: 'f-nope',
        }));
        assert.match(r.error, /not found/);
    });
});

// ===========================================================================
// Full canonical workflow — add → addFollowUp → sendQueuedPrompt
// ===========================================================================

describe('canonical workflow', () => {

    test('add (staged) → addFollowUp ×2 → sendQueuedPrompt walks the lifecycle', async () => {
        // 1. add staged main
        const added = JSON.parse(await addQueueItemImpl(access, { text: 'main' }));
        assert.equal(added.status, 'staged');

        // 2. addFollowUp ×2
        const f1 = JSON.parse(await addQueueFollowUpImpl(access, {
            queueItemId: added.id, text: 'follow-1',
        }));
        const f2 = JSON.parse(await addQueueFollowUpImpl(access, {
            queueItemId: added.id, text: 'follow-2',
        }));
        assert.equal(f1.followUpCount, 1);
        assert.equal(f2.followUpCount, 2);

        // 3. listQueue confirms 1 staged item with 2 follow-ups
        const list = JSON.parse(await listQueueImpl(access, {}));
        assert.equal(list.totalCount, 1);
        assert.equal(list.items[0].status, 'staged');
        assert.equal(list.items[0].followUpCount, 2);

        // 4. setQueueItemStatus → pending
        await setQueueItemStatusImpl(access, { queueItemId: added.id, status: 'pending' });

        // 5. sendQueuedPrompt hands to the run loop
        const sentR = JSON.parse(await sendQueuedPromptImpl(access, { queueItemId: added.id }));
        assert.equal(sentR.ok, true);
        assert.equal(sentR.status, 'sending');
        assert.equal(sentR.followUpCount, 2);
    });
});

// ===========================================================================
// A missing API key is said when the item is queued (vscimpa21)
// ===========================================================================

describe('missing API key warning', () => {
    const LINE = 'the main prompt: Anthropic profile "direct-p" (configuration "direct-c") uses the direct API, and its key variable TEST_KEY is not set';

    test('QK-1: every tool that queues, changes or sends an item answers the warning, and the item is kept', async () => {
        const access = makeAccess();
        access.missingApiKeyWarnings = () => [LINE, 'follow-up 1: another cause'];
        const added = JSON.parse(await addQueueItemImpl(access, { text: 'p', transport: 'anthropic', anthropicProfileId: 'direct-p' }));
        assert.equal(added.ok, true, 'queued all the same');
        assert.equal(added.warning, `${LINE}\nfollow-up 1: another cause`);
        const id = added.id;
        const answers = [
            await addQueuePrePromptImpl(access, { queueItemId: id, text: 'pre' }),
            await updateQueuePrePromptImpl(access, { queueItemId: id, index: 0, text: 'pre, changed' }),
            await addQueueFollowUpImpl(access, { queueItemId: id, text: 'follow' }),
            await updateQueueItemImpl(access, { queueItemId: id, text: 'p, changed' }),
        ].map((t) => JSON.parse(t));
        const followUpId = answers[2].followUpId;
        answers.push(JSON.parse(await updateQueueFollowUpImpl(access, { queueItemId: id, followUpId, text: 'follow, changed' })));
        answers.push(JSON.parse(await sendQueuedPromptImpl(access, { queueItemId: id })));
        for (const a of answers) {
            assert.equal(a.ok, true);
            assert.match(a.warning, /TEST_KEY is not set/);
        }
    });

    test('QK-3 (xqref1): another quest already queueing it is warned about, and the item is queued all the same', async () => {
        const access = makeAccess();
        const asked: Array<[unknown, unknown]> = [];
        access.crossQuestWarning = (repeatCount, pattern) => { asked.push([repeatCount, pattern]); return repeatCount === 'gx*' ? 'Another quest already has it queued: qb/default item i1 (SENDING).' : undefined; };
        const warned = JSON.parse(await addQueueItemImpl(access, { text: 'walk', repeatCount: 'gx*' }));
        assert.equal(warned.ok, true, 'queued all the same (decision (a)): ' + JSON.stringify(warned));
        assert.equal(warned.crossQuestWarning, 'Another quest already has it queued: qb/default item i1 (SENDING).');
        assert.deepEqual(asked.at(-1), ['gx*', undefined], 'asked with the walk (and the todo pattern given)');
        const quiet = JSON.parse(await addQueueItemImpl(access, { text: 'plain' }));
        assert.equal(quiet.crossQuestWarning, undefined);
    });

    test('QK-2: no warning when nothing is missing, or the queue cannot tell', async () => {
        const access = makeAccess();
        access.missingApiKeyWarnings = () => [];
        const clean = JSON.parse(await addQueueItemImpl(access, { text: 'p' }));
        assert.equal('warning' in clean, false);
        delete access.missingApiKeyWarnings;
        const unknown = JSON.parse(await addQueueItemImpl(access, { text: 'q' }));
        assert.equal('warning' in unknown, false);
    });

    test('QK-3: the descriptions say so', () => {
        assert.match(ADD_QUEUE_ITEM_TOOL.description, /`warning` in the answer names stages whose direct-API key is missing/);
    });
});

// ===========================================================================
// The live projection carries every snapshot field (vbs2)
// ===========================================================================

describe('projectQueueItem', () => {
    test('QP-1: every field of the snapshot is copied from the queue item — session included', () => {
        const item: Record<string, unknown> = { internalOnly: 'not a snapshot field' };
        QUEUE_ITEM_SNAPSHOT_FIELDS.forEach((field, i) => { item[field] = `value-${i}`; });
        const snap = projectQueueItem(item) as unknown as Record<string, unknown>;
        for (const [i, field] of QUEUE_ITEM_SNAPSHOT_FIELDS.entries()) {
            assert.equal(snap[field], `value-${i}`, field);
        }
        assert.equal(snap.session, `value-${QUEUE_ITEM_SNAPSHOT_FIELDS.indexOf('session')}`);
        assert.equal('internalOnly' in snap, false, 'only snapshot fields');
    });

    test('QP-2: originalText is never undefined', () => {
        assert.equal(projectQueueItem({ id: 'q', status: 'staged' }).originalText, '');
    });

    test('QP-3: listQueue answers the session of a projected item', async () => {
        const access = makeAccess();
        const real = { id: 'q-9', status: 'staged', originalText: 'x', createdAt: 1, session: 'vsd4-prep', followUps: [] };
        access.items = () => [projectQueueItem(real)];
        const listed = JSON.parse(await listQueueImpl(access, {}));
        assert.equal(listed.items[0].session, 'vsd4-prep');
    });

    test('QP-4: listQueue answers a walk\'s own stages and the one in flight (walkstages1)', async () => {
        const access = makeAccess();
        const at = '2026-12-15T10:00:00Z';
        const real = {
            id: 'q-10', status: 'sending', originalText: 'walk', createdAt: 1, followUps: [], repeatCount: 'group:q/g1',
            walkStageRuns: [{ kind: 'group-start', quest: 'q', todo: 'g1', text: 's', at, answeredAt: at }, { kind: 'group-end', quest: 'q', todo: 'g1', text: 'e', at }],
            walkStageActive: 1,
        };
        access.items = () => [projectQueueItem(real)];
        const listed = JSON.parse(await listQueueImpl(access, {}));
        assert.deepEqual(listed.items[0].walkStages, [{ stage: 'group start', answered: true }, { stage: 'group end', answered: false }]);
        assert.equal(listed.items[0].walkStageInFlight, 'group end');
        access.items = () => [projectQueueItem({ id: 'q-11', status: 'staged', originalText: 'x', createdAt: 1, followUps: [] })];
        const plain = JSON.parse(await listQueueImpl(access, {}));
        assert.equal(plain.items[0].walkStages, undefined);
        assert.equal(plain.items[0].walkStageInFlight, undefined);
    });
});

// ===========================================================================
// Where the done notification goes (vscimpb71)
// ===========================================================================

describe('the done notification\'s quest and run', () => {
    function withTargets(): { access: FakeAccess; enqueued: Array<Record<string, unknown>>; patches: Array<Record<string, unknown>> } {
        const access = makeAccess();
        const enqueued: Array<Record<string, unknown>> = [];
        const patches: Array<Record<string, unknown>> = [];
        const enqueue = access.enqueue.bind(access);
        access.enqueue = async (input) => { enqueued.push(input as unknown as Record<string, unknown>); return enqueue(input); };
        access.currentQuest = () => 'q1';
        access.runs = () => ['default', 'r1', 'r2'];
        access.questExists = (q) => ['q1', 'q2'].includes(q);
        access.questRunExists = (q, r) => r === 'default' || (q === 'q2' && r === 'rx');
        access.updateItemDoneNotification = (_id, patch) => { patches.push(patch); return true; };
        return { access, enqueued, patches };
    }

    test('QD-1: tomAi_addQueueItem sets them, refuses what does not exist', async () => {
        const t = withTargets();
        const ok = JSON.parse(await addQueueItemImpl(t.access, { text: 'p', doneNotificationPrompt: 'n', doneNotificationQuest: 'q2', doneNotificationRun: 'rx' }));
        assert.equal(ok.ok, true, JSON.stringify(ok));
        assert.equal(t.enqueued[0].doneNotificationQuest, 'q2');
        assert.equal(t.enqueued[0].doneNotificationRun, 'rx');
        assert.equal(JSON.parse(await addQueueItemImpl(t.access, { text: 'p', doneNotificationRun: 'r2' })).ok, true, 'a run of this quest');
        assert.equal(t.enqueued[1].doneNotificationQuest, undefined);
        assert.equal(JSON.parse(await addQueueItemImpl(t.access, { text: 'p', doneNotificationQuest: 'q1', doneNotificationRun: 'r1' })).ok, true, 'this quest named');
        const refusals: Array<[Record<string, unknown>, RegExp]> = [
            [{ doneNotificationQuest: 'q9' }, /no quest "q9" for the done notification/],
            [{ doneNotificationQuest: 'q2', doneNotificationRun: 'r1' }, /"q2" has no process run "r1"/],
            [{ doneNotificationRun: 'rx' }, /no run "rx" for the done notification; its runs: default, r1, r2/],
        ];
        for (const [input, message] of refusals) {
            const before = t.enqueued.length;
            const r = JSON.parse(await addQueueItemImpl(t.access, { text: 'p', ...input } as never));
            assert.equal(r.ok, false, JSON.stringify(input));
            assert.match(r.error, message);
            assert.equal(t.enqueued.length, before, 'nothing queued');
        }
    });

    test('QD-2: tomAi_updateQueueItem changes them; \'\' resets', async () => {
        const t = withTargets();
        const id = JSON.parse(await addQueueItemImpl(t.access, { text: 'p' })).id;
        assert.equal(JSON.parse(await updateQueueItemImpl(t.access, { queueItemId: id, doneNotificationQuest: 'q2', doneNotificationRun: 'rx' })).ok, true);
        assert.deepEqual(t.patches[0], { quest: 'q2', run: 'rx' });
        assert.equal(JSON.parse(await updateQueueItemImpl(t.access, { queueItemId: id, doneNotificationQuest: '', doneNotificationRun: '' })).ok, true);
        assert.deepEqual(t.patches[1], { quest: '', run: '' }, 'reset to the default');
        const bad = JSON.parse(await updateQueueItemImpl(t.access, { queueItemId: id, doneNotificationRun: 'nope' }));
        assert.match(bad.error, /no run "nope"/);
        assert.equal(t.patches.length, 2, 'nothing changed');
        for (const tool of [ADD_QUEUE_ITEM_TOOL, UPDATE_QUEUE_ITEM_TOOL]) {
            const props = (tool.inputSchema as { properties: Record<string, unknown> }).properties;
            assert.ok(props.doneNotificationQuest && props.doneNotificationRun, tool.name);
        }
    });
});

// ===========================================================================
// TODO and GROUP items (vscimpb127)
// ===========================================================================

describe('TODO and GROUP items through the tools', () => {
    /** A fake that knows the window's quest `q` and three todos; it records what was enqueued. */
    function withTodos(): { access: FakeAccess; enqueued: EnqueueInput[] } {
        const access = makeAccess();
        const enqueued: EnqueueInput[] = [];
        const original = access.enqueue.bind(access);
        access.enqueue = async (input) => { enqueued.push(input); return original(input); };
        const todos: Record<string, { id: string; status?: string; comprised_of?: string[] }> = {
            t1: { id: 't1', status: 'not-started' },
            g1: { id: 'g1', status: 'group', comprised_of: ['t1', 'q/t2', 'other/x'] },
        };
        access.todoQueueItem = (kind, id) => ({ spec: todoQueueItemSpec(kind, 'q', id, todos[id]), text: `walk prompt for a ${kind}` });
        return { access, enqueued };
    }

    test('TQI-1: tomAi_addQueueItem todo / group', async () => {
        const { access, enqueued } = withTodos();
        const todo = JSON.parse(await addQueueItemImpl(access, { todo: 't1' } as never));
        assert.equal(todo.ok, true, JSON.stringify(todo));
        assert.equal(enqueued[0].repeatCount, 'todo:q/t1');
        assert.equal(enqueued[0].todoIdPattern, 't1');
        assert.equal(enqueued[0].originalText, 'walk prompt for a todo', 'default text: the walk prompt');
        const group = JSON.parse(await addQueueItemImpl(access, { group: 'g1', text: 'my own ${repeatTodoId}', position: 0 } as never));
        assert.equal(group.ok, true);
        assert.equal(enqueued[1].repeatCount, 'group:q/g1');
        assert.equal(enqueued[1].todoIdPattern, 'g1,t1,t2', 'the group and its members of this quest');
        assert.equal(enqueued[1].originalText, 'my own ${repeatTodoId}');
        assert.equal(enqueued[1].position, 0, 'the front of the queue');
    });

    test('TQI-2: refusals', async () => {
        const { access } = withTodos();
        const call = async (input: Record<string, unknown>) => JSON.parse(await addQueueItemImpl(access, input as never));
        assert.equal((await call({ todo: 'nope' })).code, 'unknownTodo');
        assert.equal((await call({ group: 't1' })).code, 'notAGroup');
        assert.equal((await call({ group: 'nope' })).code, 'unknownTodo');
        assert.equal((await call({ todo: 't1', group: 'g1' })).code, 'invalidTodoItem');
        assert.equal((await call({ todo: 't1', repeatCount: 3 })).code, 'invalidTodoItem');
        const bare = makeAccess();
        assert.equal(JSON.parse(await addQueueItemImpl(bare, { todo: 't1' } as never)).code, 'invalidTodoItem', 'no todo access: refused');
    });

    test('TQI-3: tomAi_listQueue answers each item\'s kind; the schema has todo and group', async () => {
        const { access } = withTodos();
        await addQueueItemImpl(access, { todo: 't1' } as never);
        await addQueueItemImpl(access, { group: 'g1' } as never);
        await addQueueItemImpl(access, { text: 'walk', repeatCount: 'x*' } as never);
        await addQueueItemImpl(access, { text: 'again', repeatCount: 2 } as never);
        await addQueueItemImpl(access, { text: 'once' } as never);
        const listed = JSON.parse(await listQueueImpl(access, {} as never));
        assert.deepEqual(listed.items.map((i: { kind: string }) => i.kind), ['todo', 'group', 'prefix', 'iteration', 'prompt']);
        const props = (ADD_QUEUE_ITEM_TOOL.inputSchema as { properties: Record<string, unknown>; required?: string[] });
        assert.ok(props.properties.todo && props.properties.group);
        assert.ok(!(props.required ?? []).includes('text'), 'text is optional with todo / group');
    });
});

describe('control items through tomAi_addQueueItem (vscimpb187)', () => {
    test('QCT-1: a control item is queued with its label and text, never as a prompt', async () => {
        const access = makeAccess();
        const enqueued: EnqueueInput[] = [];
        const original = access.enqueue.bind(access);
        access.enqueue = async (input) => { enqueued.push(input); return original(input); };
        const r = JSON.parse(await addQueueItemImpl(access, { control: { kind: 'run-pause', run: 'r2' }, run: 'r1', deferSend: false } as never));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.label, 'CONTROL · PAUSE RUN r2');
        assert.deepEqual(r.control, { kind: 'run-pause', run: 'r2' });
        assert.equal(r.status, 'pending');
        assert.deepEqual(enqueued[0].control, { kind: 'run-pause', run: 'r2' });
        assert.equal(enqueued[0].run, 'r1');
        assert.match(enqueued[0].originalText, /pause run r2/);
        const notify = JSON.parse(await addQueueItemImpl(access, { control: { kind: 'notify', text: '${run} done', channel: 'telegram' } } as never));
        assert.equal(notify.status, 'staged', 'staged by default, like every item');
    });

    test('QCT-2: refusals', async () => {
        const access = makeAccess();
        const call = async (input: Record<string, unknown>) => JSON.parse(await addQueueItemImpl(access, input as never));
        for (const [input, why] of [
            [{ control: { kind: 'reboot' } }, /kind/],
            [{ control: { kind: 'process-move' } }, /Proceed/],
            [{ control: { kind: 'run-pause' } }, /run/],
            [{ control: { kind: 'run-start', run: '*' } }, /\*/],
            [{ control: { kind: 'silence', run: 'r1' } }, /`run` makes no sense/],
            [{ control: { kind: 'notify' } }, /text/],
            [{ control: { kind: 'notify', text: 'x', channel: 'pigeon' } }, /channel/],
            [{ control: { kind: 'run-pause', run: 'r2' }, text: 'a prompt' }, /`text` makes no sense with `control`/],
            [{ control: { kind: 'silence' }, session: 's', role: 'r' }, /`session`, `role` make no sense/],
        ] as Array<[Record<string, unknown>, RegExp]>) {
            const r = await call(input);
            assert.equal(r.ok, false, JSON.stringify(input));
            assert.equal(r.code, 'invalidControl', JSON.stringify(input));
            assert.match(r.error, why, JSON.stringify(input));
        }
        assert.equal(access._items.length, 0, 'nothing queued');
        const props = (ADD_QUEUE_ITEM_TOOL.inputSchema as { properties: Record<string, { properties?: Record<string, unknown> }> }).properties;
        assert.ok(props.control?.properties?.kind, 'the schema has control');
    });

    test('QCT-3: the further kinds (vscimpb188)', async () => {
        const access = makeAccess();
        for (const control of [
            { kind: 'wait-todo', todo: 'tom_core/abc1' }, { kind: 'wait-time', at: '03:00' }, { kind: 'barrier', name: 'phase2', count: 2 },
            { kind: 'wait-user', text: 'look' }, { kind: 'set-variable', name: 'v', value: 'x' }, { kind: 'night-mode', on: false, quest: '*' },
            { kind: 'proceed', run: 'chg1' }, { kind: 'heartbeat' }, { kind: 'send-to-quest', quest: 'q2', send: { text: 'hi' } },
        ]) {
            const r = JSON.parse(await addQueueItemImpl(access, { control } as never));
            assert.equal(r.ok, true, JSON.stringify([control, r]));
        }
        const bad = JSON.parse(await addQueueItemImpl(access, { control: { kind: 'wait-time', at: '03:00', minutes: 5 } } as never));
        assert.equal(bad.code, 'invalidControl');
        const kinds = ((ADD_QUEUE_ITEM_TOOL.inputSchema as { properties: Record<string, { properties: Record<string, { enum?: string[] }> }> }).properties.control.properties.kind.enum) ?? [];
        assert.ok(['wait-todo', 'wait-run', 'barrier', 'wait-time', 'wait-user', 'set-variable', 'set-aspect', 'night-mode', 'proceed', 'heartbeat', 'send-to-quest'].every((k) => kinds.includes(k)));
    });
});

// ===========================================================================
// Process items (collab_execution 04_cex4): `process` on tomAi_addQueueItem and tomAi_sendItemToQuest
// ===========================================================================

describe('process items (04_cex4)', () => {
    test('PQP-1: tomAi_addQueueItem {process}', async () => {
        const access = makeAccess();
        const seen: EnqueueInput[] = [];
        const enqueue = access.enqueue.bind(access);
        access.enqueue = async (input) => { seen.push(input); if (input.process?.todo === 'refused') { throw new Error('Process item refused: the lane "default" runs no process'); } return enqueue(input); };
        const okAnswer = JSON.parse(await addQueueItemImpl(access, { process: { id: 'todo_main', todo: 't1' }, run: undefined } as never));
        assert.equal(okAnswer.ok, true, JSON.stringify(okAnswer));
        assert.deepEqual(seen[0].process, { id: 'todo_main', todo: 't1' });
        assert.equal(seen[0].originalText, '', 'no text: the prompts come from the process');
        assert.equal(seen[0].initialStatus, 'staged');
        for (const [input, code] of [
            [{ process: { id: 'todo_main' } }, 'invalidProcess'],
            [{ process: { id: 'todo_main', todo: 't1' }, todo: 't1' }, 'invalidProcess'],
            [{ process: { id: 'todo_main', todo: 't1' }, repeatCount: 3 }, 'invalidProcess'],
            [{ process: { id: 'todo_main', todo: 't1' }, followUps: [{ text: 'x' }] }, 'invalidProcess'],
            [{ process: { id: 'todo_main', todo: 'refused' } }, 'processRefused'],
        ] as Array<[Record<string, unknown>, string]>) {
            const r = JSON.parse(await addQueueItemImpl(access, input as never));
            assert.equal(r.code, code, JSON.stringify(input));
        }
        const props = (ADD_QUEUE_ITEM_TOOL.inputSchema as { properties: Record<string, { required?: string[] }> }).properties;
        assert.deepEqual(props.process?.required, ['id', 'todo']);
    });

    test('PQP-2: tomAi_sendItemToQuest {process} needs a run other than default', async () => {
        const { sendItemToQuestImpl } = await import('../send-to-quest-tools.js');
        for (const input of [{ quest: 'q2', process: { id: 'p', todo: 't' } }, { quest: 'q2', process: { id: 'p', todo: 't' }, run: 'default' }]) {
            const r = JSON.parse(await sendItemToQuestImpl({} as never, input as never));
            assert.equal(r.code, 'invalidProcess', JSON.stringify(input));
            assert.match(r.error, /runs no process/);
        }
        const both = JSON.parse(await sendItemToQuestImpl({} as never, { quest: 'q2', process: { id: 'p', todo: 't' }, run: 'r1', group: 'g' } as never));
        assert.equal(both.code, 'invalidProcess');
    });
});

describe('the work type pin through the queue tools (05_cex3)', () => {
    test('PQW-1: tomAi_addQueueItem and tomAi_updateQueueItem take `workType`, checked by the queue', async () => {
        const access = makeAccess();
        const checked: Array<{ item: Record<string, unknown>; pin: string }> = [];
        access.checkWorkTypePin = async (item, pin) => {
            checked.push({ item: { ...item }, pin });
            if (pin === 'todo_flow') { return { ok: false, code: 'invalidWorkType', error: 'todo_flow is no queued-prompt process; nothing was written.' }; }
            if (pin === 'group_flow') { return { ok: true, value: 'todo_flow', proposal: 'group_flow', asked: true }; }
            return { ok: true, value: pin };
        };
        const seen: EnqueueInput[] = [];
        const enqueue = access.enqueue.bind(access);
        access.enqueue = async (input) => { seen.push(input); return enqueue(input); };
        const pins: Record<string, string> = {};
        access.updateItemWorkType = (id, pin) => { pins[id] = pin; return id !== 'q-frozen'; };

        const added = JSON.parse(await addQueueItemImpl(access, { text: 'Refactor', run: 'chg1', workType: 'prompt_qa' } as never));
        assert.equal(added.ok, true, JSON.stringify(added));
        assert.equal(added.workType, 'prompt_qa');
        assert.equal(seen[0].workType, 'prompt_qa');
        assert.equal(checked[0].item.run, 'chg1');

        const refused = JSON.parse(await addQueueItemImpl(access, { text: 'Refactor', run: 'chg1', workType: 'todo_flow' } as never));
        assert.deepEqual([refused.ok, refused.code], [false, 'invalidWorkType']);
        assert.equal(seen.length, 1, 'nothing queued');

        const proposed = JSON.parse(await addQueueItemImpl(access, { text: 'x', run: 'chg1', workType: 'group_flow' } as never));
        assert.deepEqual([proposed.workType, proposed.workTypeProposal, proposed.workTypeDecidedBy], ['todo_flow', 'group_flow', 'user'], 'the user picked');

        const updated = JSON.parse(await updateQueueItemImpl(access, { queueItemId: added.id, workType: 'none' } as never));
        assert.equal(updated.ok, true, JSON.stringify(updated));
        assert.equal(pins[added.id], 'none');
        const cleared = JSON.parse(await updateQueueItemImpl(access, { queueItemId: added.id, workType: '' } as never));
        assert.equal(cleared.ok, true);
        assert.equal(pins[added.id], '', '\'\' removes the pin without a check');
        assert.equal(checked.filter((c) => c.pin === '').length, 0);

        const props = (ADD_QUEUE_ITEM_TOOL.inputSchema as { properties: Record<string, { description?: string }> }).properties;
        assert.match(props.workType?.description ?? '', /proposal/);
        const updateProps = (UPDATE_QUEUE_ITEM_TOOL.inputSchema as { properties: Record<string, { description?: string }> }).properties;
        assert.match(updateProps.workType?.description ?? '', /removes it/);
    });

    test('PQW-2: without the queue\'s check `workType` is refused', async () => {
        const access = makeAccess();
        const r = JSON.parse(await addQueueItemImpl(access, { text: 'x', workType: 'prompt_qa' } as never));
        assert.deepEqual([r.ok, r.code], [false, 'invalidWorkType']);
    });
});
