/**
 * What a Web Push to the phone says (src/utils/remotePushEvents.ts).
 *
 *   RPE-1 each event type and kind to its push kind (the section's table); an ask closing, a queue or todo event none
 *   RPE-2 the settings applied: push off, a kind off, no contact — nothing is sent
 *   RPE-3 the entry: the real title and first lines, the tag (ask, todo, item, event), the URL per kind (an ask's Q&A
 *         page or MD Browser page, a decision todo, Needs attention, a failed item's queue, the notifications row)
 *   RPE-4 the coalescing: the first push at once, what arrives within 10 s held (one per tag) and sent as one at the next
 *         slot ("N things wait"), per subscription
 *   RPE-5 the payload and the 4 KB cut: the open tags first, then the body, then the title; the open row tags
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    PUSH_PAYLOAD_MAX_BYTES, PushCoalescer, combineEntries, cutPushPayload, openRowTag, pushAllowed, pushEntryOf, pushKindOf, pushPayload, type PushEntry,
} from '../remotePushEvents.js';
import type { NotificationEvent } from '../notificationEvents.js';
import { REMOTE_CONTROL_DEFAULTS } from '../remoteControlSettings.js';

const ev = (type: string, over: Partial<NotificationEvent> = {}): NotificationEvent => ({
    id: `e-${type}`, type: type as NotificationEvent['type'], at: '2026-12-26T10:00:00Z', windowId: 'w2', quest: 'q1', run: 'r1', who: { kind: 'agent' }, ...over,
});
const user = (kind: string | undefined, extra: Record<string, unknown> = {}): Partial<NotificationEvent> => ({ user: { ...(kind ? { kind } : {}), title: 'T', ...extra } as NotificationEvent['user'] });

describe('what a push to the phone says', () => {
    test('RPE-1: the push kinds', () => {
        const cases: Array<[NotificationEvent, string | undefined]> = [
            [ev('askOpened', user('question')), 'question'],
            [ev('askOpened', user('picker')), 'question'],
            [ev('askOpened', user('approval')), 'question'],
            [ev('askOpened', user('plan')), 'question'],
            [ev('askOpened', user('mdBrowser')), 'mdBrowser'],
            [ev('decisionWaiting', user(undefined)), 'processDecision'],
            [ev('userTodo', user('decision-needed')), 'decisionTodo'],
            [ev('userTodo', user('failed')), 'failed'],
            [ev('userTodo', user('user action')), 'message'],
            [ev('attention', user(undefined)), 'attention'],
            [ev('queueHolding', user('error')), 'failed'],
            [ev('queueHolding', user('checkpoint')), 'checkpoint'],
            [ev('subprocessSuggested', user(undefined)), 'checkpoint'],
            [ev('queueHolding', user('decision-needed')), 'queueHeld'],
            [ev('queueHolding', user('item-blocked')), 'queueHeld'],
            [ev('queueHolding', user('needs attention')), 'queueHeld'],
            [ev('queueHolding', user('paused')), 'queueHeld'],
            [ev('queueHolding', user('resumed')), undefined],
            [ev('queueHolding', user('checkpoint-passed')), undefined],
            [ev('answer', user('answer')), 'answer'],
            [ev('userNotified', user(undefined)), 'message'],
            [ev('todoSuggested', user(undefined)), 'message'],
            [ev('runFinished', { item: { id: 'i', run: 'r1', kind: 'run', preview: '2 items sent' } }), 'runFinished'],
            [ev('askClosed', user('question')), undefined],
            [ev('itemQueued'), undefined],
            [ev('todoChanged'), undefined],
        ];
        for (const [e, want] of cases) { assert.equal(pushKindOf(e), want, `${e.type}/${e.user?.kind ?? ''}`); }
    });

    test('RPE-2: the settings applied', () => {
        const on = { push: { ...REMOTE_CONTROL_DEFAULTS.push, events: { ...REMOTE_CONTROL_DEFAULTS.push.events }, contact: 'me@example.org' } };
        assert.equal(pushAllowed('question', on), true);
        assert.equal(pushAllowed('answer', on), false, 'off by default');
        assert.equal(pushAllowed('question', { push: { ...on.push, enabled: false } }), false, 'push off');
        assert.equal(pushAllowed('question', { push: { ...on.push, events: { ...on.push.events, question: false } } }), false, 'the kind off');
        assert.equal(pushAllowed('question', { push: { ...on.push, contact: undefined } }), false, 'no contact: nothing is sent');
    });

    test('RPE-3: the entry', () => {
        const ask = pushEntryOf(ev('askOpened', user('question', { key: 'ask-7', title: 'Ship tonight?', details: ['Questions:', '1. Ship?\n2. Now?', '', 'extra'] })), 'question');
        assert.deepEqual(ask, { kind: 'question', tag: 'ask:ask-7', title: 'Ship tonight?', body: 'Questions:\n1. Ship?\n2. Now?', url: '/w/w2/qaPanel?ask=ask-7' });
        assert.equal(pushEntryOf(ev('askOpened', user('mdBrowser', { key: 'md-5' })), 'mdBrowser').url, '/w/w2/markdownBrowser?ask=md-5');
        const todo = pushEntryOf(ev('userTodo', { ...user('decision-needed'), todo: { quest: 'q1', id: 'x1', fields: [] } }), 'decisionTodo');
        assert.deepEqual([todo.tag, todo.url], ['todo:q1/x1', '/w/all/qaPanel?todo=q1%2Fx1']);
        const att = pushEntryOf(ev('attention', user('attention', { key: 'att-3' })), 'attention');
        assert.equal(att.url, '/w/all/qaPanel?attention=att-3&tab=attention');
        const failed = pushEntryOf(ev('queueHolding', user('error', { queueItemId: 'it-9' })), 'failed');
        assert.deepEqual([failed.tag, failed.url], ['item:it-9', '/w/w2/queueEditor?run=r1']);
        const msg = pushEntryOf(ev('userNotified', user(undefined, { title: 'Build done' })), 'message');
        assert.deepEqual([msg.tag, msg.url], ['event:e-userNotified', '/w/all/userNotifications?row=e-userNotified']);
        const run = pushEntryOf(ev('runFinished', { item: { id: 'i', run: 'r1', kind: 'run', preview: '2 items sent; last: x' } }), 'runFinished');
        assert.deepEqual([run.title, run.body], ['r1: 2 items sent; last: x', '2 items sent; last: x']);
    });

    test('RPE-4: the coalescing', () => {
        const entry = (tag: string): PushEntry => ({ kind: 'question', tag, title: `T ${tag}`, body: '', url: '/x' });
        const c = new PushCoalescer(10_000);
        assert.deepEqual(c.add('s1', entry('a'), 0), { send: [entry('a')] }, 'the first at once');
        assert.deepEqual(c.add('s1', entry('b'), 2000), { dueAt: 10_000 });
        c.add('s1', entry('c'), 3000);
        c.add('s1', { ...entry('b'), title: 'newer b' }, 4000);
        assert.deepEqual(c.add('s2', entry('z'), 4000), { send: [entry('z')] }, 'per subscription');
        assert.deepEqual(c.take('s1', 9000), [], 'not yet');
        const held = c.take('s1', 10_000);
        assert.deepEqual(held.map((e) => e.title), ['T c', 'newer b'], 'one per tag, the newest');
        const one = combineEntries(held);
        assert.equal(one.title, '2 things wait');
        assert.equal(one.body, '• T c\n• newer b');
        assert.equal(one.url, '/w/all/userNotifications');
        assert.deepEqual(combineEntries([entry('a')]), entry('a'));
        assert.deepEqual(c.add('s1', entry('d'), 12_000), { dueAt: 20_000 }, 'the next slot after the last push');
        assert.deepEqual(c.waiting(), ['s1']);
        c.forget('s1');
        assert.deepEqual(c.waiting(), []);
    });

    test('RPE-5: the payload and the cut', () => {
        const entry: PushEntry = { kind: 'question', tag: 'ask:a', title: 'T', body: 'B', url: '/u' };
        assert.deepEqual(pushPayload(entry, 2, ['ask:a', 'todo:q/x']), { v: 1, tag: 'ask:a', title: 'T', body: 'B', url: '/u', open: 2, openTags: ['ask:a', 'todo:q/x'] });
        const big = pushPayload({ ...entry, title: 't'.repeat(3000), body: 'b'.repeat(5000) }, 99, Array.from({ length: 300 }, (_, i) => `ask:${i}`));
        const cut = cutPushPayload(big);
        assert.ok(Buffer.byteLength(cut) <= PUSH_PAYLOAD_MAX_BYTES);
        const parsed = JSON.parse(cut);
        assert.deepEqual(parsed.openTags, [], 'the open tags go first');
        assert.ok(parsed.body.endsWith('…') && parsed.body.length < 5000);
        assert.equal(parsed.url, '/u', 'the URL is kept');
        assert.equal(cutPushPayload(pushPayload(entry, 0, [])), JSON.stringify(pushPayload(entry, 0, [])), 'a small payload is not cut');
        assert.equal(openRowTag({ type: 'askOpened', key: 'ask-7', id: 'e1' }), 'ask:ask-7');
        assert.equal(openRowTag({ type: 'userTodo', todo: { quest: 'q1', id: 'x1' }, id: 'e2' }), 'todo:q1/x1');
        assert.equal(openRowTag({ type: 'decisionWaiting', id: 'e3' }), 'event:e3');
    });
});
