/**
 * Messages as queue items: the pure rules (collab_execution 07_cex2, utils/agentMessages.ts).
 *
 *   AMSG-1 the delivery rules, the first that applies: inbox, waiting, urgent (only where the running turn takes it),
 *          queued
 *   AMSG-2 the item's text per kind, its chat variables, the entry read back
 *   AMSG-3 events of one release for one run: the waiting event item they join, the texts and data combined
 *   AMSG-4 the reminder: only handled, unanswered asks and waits to the supervisor; the interval; the setting
 *   AMSG-5 inside a long item (DP-401): every message that came in during an iteration, oldest first; none before the
 *          first iteration or after the last; a message in front of a long item that stepped aside
 */

/* eslint-disable @typescript-eslint/naming-convention -- the entry file's YAML keys and the chat variables' names */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    agentMessageMetaToYaml, combineEvents, deliveryRule, eventItemToJoin, messageChatVariables, messageInLongItemSlot,
    messagesBetweenIterations, messageText, parseAgentMessageMeta, reminderDue, reminderExchanges, reminderMinutesOf, reminderText,
    type AgentMessageMeta, type ReminderExchange,
} from '../agentMessages';

const ask: AgentMessageMeta = { kind: 'ask', from: 'uam/docs', exchangeId: 'x-261211-1', group: 'default', data: { v: 1 } };

describe('messages as queue items: the rules', () => {
    test('AMSG-1: the delivery rules', () => {
        const at = (windowOpen: boolean, waiting: boolean, runningTakesMessages: boolean, urgent: boolean) => deliveryRule({ windowOpen, waiting, runningTakesMessages }, urgent);
        assert.equal(at(false, true, true, true), 'inbox', 'no window of the quest: its inbox');
        assert.equal(at(true, true, true, true), 'waiting', 'a waiting turn takes it first');
        assert.equal(at(true, false, true, true), 'urgent', 'urgent into a running Agent SDK turn');
        assert.equal(at(true, false, false, true), 'queued', 'urgent, but the turn takes no message (not the Agent SDK): an item');
        assert.equal(at(true, false, true, false), 'queued', 'not urgent: an item after the turn');
        assert.equal(at(true, false, false, false), 'queued', 'not in a turn: an item now');
    });

    test('AMSG-2: text, variables, entry', () => {
        const text = messageText(ask, 'Which version?');
        assert.match(text, /^\*\*Message\*\* from uam\/docs — asks \(group default\), exchange x-261211-1/);
        assert.match(text, /tomAi_answerAgent \{exchangeId: "x-261211-1", text\}/);
        assert.match(messageText({ kind: 'tell', from: 'uam/qm' }, 'fyi'), /It needs no answer\./);
        assert.match(messageText({ kind: 'event', from: 'extension', release: 'app@1.2.0', events: 3 }, 'x'), /^\*\*Event of app@1\.2\.0\*\* \(from the extension, 3 events\)/);
        assert.deepEqual(messageChatVariables(ask), {
            'message-exchange-id': 'x-261211-1', 'message-kind': 'ask', 'message-from': 'uam/docs', 'message-group': 'default', 'message-data': '{"v":1}',
        });
        assert.deepEqual(messageChatVariables({ kind: 'event', from: 'extension' })['message-data'], '');
        const full: AgentMessageMeta = { ...ask, release: 'app@1.2.0', events: 2, exchanges: ['x-1'], body: 'b' };
        assert.deepEqual(parseAgentMessageMeta(agentMessageMetaToYaml(full)), full);
        assert.equal(parseAgentMessageMeta({ kind: 'shout', from: 'a' }), undefined);
        assert.equal(parseAgentMessageMeta({ kind: 'ask' }), undefined, 'no sender');
    });

    test('AMSG-3: events of one release combined', () => {
        const ev = (id: string, run: string, status: string, release?: string) => ({ id, run, status, agentMessage: { kind: 'event' as const, from: 'extension', ...(release ? { release } : {}) } });
        const items = [ev('e1', 'r1', 'sending', 'app@1.2.0'), ev('e2', 'r2', 'pending', 'app@1.2.0'), ev('e3', 'r1', 'pending', 'app@1.2.0'), ev('e4', 'r1', 'pending', 'app@1.3.0')];
        assert.equal(eventItemToJoin(items, 'r1', 'app@1.2.0')?.id, 'e3', 'the waiting one of that release in that run');
        assert.equal(eventItemToJoin(items, 'r1', 'lib@1.0.0'), undefined);
        assert.equal(eventItemToJoin(items, 'r1', undefined), undefined, 'an event of no release is its own item');
        const one = combineEvents({ meta: { kind: 'event', from: 'extension', release: 'app@1.2.0', data: { n: 1 } }, body: 'first' }, { meta: { kind: 'event', from: 'extension', data: { n: 2 } }, body: 'second' });
        assert.deepEqual([one.meta.events, one.meta.data, one.body], [2, [{ n: 1 }, { n: 2 }], 'first\n\n---\n\nsecond']);
        const two = combineEvents(one, { meta: { kind: 'event', from: 'extension', data: { n: 3 } }, body: 'third' });
        assert.deepEqual([two.meta.events, (two.meta.data as unknown[]).length], [3, 3]);
    });

    test('AMSG-4: the reminder', () => {
        const S = { quest: 'q', run: 'qm' };
        const x = (id: string, o: Partial<ReminderExchange> = {}): ReminderExchange => ({
            id, to: S, from: { quest: 'q', run: 'a' }, kind: 'ask', state: 'open', text: `about ${id}`, group: 'default', delivered: { how: 'queued', at: 't' }, ...o,
        });
        const list = reminderExchanges([
            x('x1'), x('x2', { kind: 'wait' }), x('x3', { kind: 'tell' }), x('x4', { state: 'answered' }), x('x5', { delivered: undefined }),
            x('x6'), x('x7', { to: { quest: 'q', run: 'other' } }),
        ], S, new Set(['x6']));
        assert.deepEqual(list.map((l) => l.id), ['x1', 'x2'], 'open asks and waits whose delivery was handled; not one whose item still waits');
        assert.match(reminderText(list), /^2 exchanges to you are still unanswered:\n\n- x1 \(ask, group default\) from q\/a: about x1/);
        assert.equal(reminderDue(0, 119_999, 2), false);
        assert.equal(reminderDue(0, 120_000, 2), true);
        assert.equal(reminderDue(0, 1e9, 0), false, '0: off');
        assert.deepEqual([reminderMinutesOf(undefined), reminderMinutesOf(5), reminderMinutesOf(0), reminderMinutesOf(-1)], [2, 5, 0, 2]);
    });

    test('AMSG-5: inside a long item', () => {
        const loop = { id: 'L', status: 'sending', startedAt: 't' };
        const lane = [loop, { id: 'm1', status: 'pending', message: true }, { id: 'p', status: 'pending' }, { id: 'm2', status: 'pending', message: true }, { id: 'm0', status: 'sent', message: true }];
        assert.deepEqual(messagesBetweenIterations(lane, loop, 1, true).map((i) => i.id), ['m1', 'm2'], 'both messages of the iteration, oldest first');
        assert.deepEqual(messagesBetweenIterations(lane, loop, 0, true), [], 'before the first iteration went out');
        assert.deepEqual(messagesBetweenIterations(lane, loop, 3, false), [], 'after the last');
        const stepped = [{ id: 'm1', status: 'sending', message: true }, { id: 'm2', status: 'pending', message: true }, { id: 'L', status: 'pending', startedAt: 't' }];
        const isLong = (i: { id: string }) => i.id === 'L';
        assert.equal(messageInLongItemSlot(stepped, stepped[0], isLong), true, 'the first message, behind it another, then the walk');
        assert.equal(messageInLongItemSlot(stepped, stepped[1], isLong), true);
        assert.equal(messageInLongItemSlot([{ id: 'm', status: 'pending', message: true }, { id: 'L', status: 'pending' }], { id: 'm', status: 'pending', message: true }, isLong), false, 'a walk that has not begun');
        assert.equal(messageInLongItemSlot([{ id: 'p', status: 'pending' }, stepped[2]], { id: 'p', status: 'pending' }, isLong), false, 'not a message');
    });
});
