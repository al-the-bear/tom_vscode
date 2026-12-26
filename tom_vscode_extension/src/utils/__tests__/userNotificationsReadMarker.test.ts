/**
 * The read marker and the remote page of USER NOTIFICATIONS (src/utils/userNotifications.ts; the idea remote_control,
 * part-notifications).
 *
 *   UNR-1 the read marker's file beside the dismissed set: read (missing or damaged: empty), ids added and kept once,
 *         ids no longer in the log dropped, written whole; the dismissed set's helpers unchanged
 *   UNR-2 the unread count beside openAskCount: rows not seen, whatever their state; the unseen ids
 *   UNR-3 the remote allow-list and the navigating types
 *   UNR-4 the navigation: an open ask to its window's Q&A page (an MD Browser ask: its Asks tab), a todo waiting for
 *         decisions to the Todos page, an answer and a Q&A tab to the Q&A page, a todo link; an answered ask, the release
 *         explorer and bringing a window forward "only at the desk"
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    USER_DISMISSED_FILE, USER_NOTIFICATIONS_NAVIGATE_TYPES, USER_NOTIFICATIONS_REMOTE_MESSAGES, USER_SEEN_FILE, addDismissed, addSeen, notificationNavigateUrl,
    openAskCount, readDismissed, readSeen, unreadCount, unseenIds, type UserNotificationRow,
} from '../userNotifications.js';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'user-seen-'));
after(() => fs.rmSync(DIR, { recursive: true, force: true }));

const row = (id: string, over: Partial<UserNotificationRow> = {}): UserNotificationRow => ({
    id, type: 'userNotified', icon: 'bell', title: id, windowId: 'w1', quest: 'q1', run: 'default', at: '2026-12-26T10:00:00Z', state: 'notice', details: [], ...over,
});

describe('the read marker of USER NOTIFICATIONS', () => {
    test('UNR-1: the file', () => {
        const file = path.join(DIR, USER_SEEN_FILE);
        assert.equal(USER_SEEN_FILE, 'user-seen.json');
        assert.notEqual(USER_SEEN_FILE, USER_DISMISSED_FILE);
        assert.deepEqual([...readSeen(file)], [], 'missing: nothing seen');
        addSeen(file, ['e2', 'e1']);
        addSeen(file, ['e1', 'e3']);
        assert.deepEqual([...readSeen(file)].sort(), ['e1', 'e2', 'e3'], 'each id once');
        assert.equal(fs.readFileSync(file, 'utf8'), '["e1","e2","e3"]\n', 'written whole, sorted');
        addSeen(file, ['e4'], new Set(['e2', 'e4']));
        assert.deepEqual([...readSeen(file)].sort(), ['e2', 'e4'], 'ids gone from the log dropped');
        fs.writeFileSync(file, '{damaged');
        assert.deepEqual([...readSeen(file)], [], 'damaged: nothing seen');
        const dismissed = path.join(DIR, USER_DISMISSED_FILE);
        addDismissed(dismissed, ['d1']);
        assert.deepEqual([...readDismissed(dismissed)], ['d1'], 'the dismissed set as before');
    });

    test('UNR-2: the unread count', () => {
        const rows = [row('a', { state: 'open', key: 'k' }), row('b', { state: 'answered' }), row('c')];
        assert.equal(openAskCount(rows), 1);
        assert.equal(unreadCount(rows, new Set()), 3, 'nothing seen: every row');
        assert.equal(unreadCount(rows, new Set(['a', 'c', 'gone'])), 1);
        assert.deepEqual(unseenIds(rows, new Set(['b'])), ['a', 'c']);
    });

    test('UNR-3: the allow-list', () => {
        assert.deepEqual([...USER_NOTIFICATIONS_REMOTE_MESSAGES], ['ready', 'dismiss', 'dismissAnswered', 'answerInline', 'answerDecisions', 'decisionsDone', 'skipDecisions', 'continueCheckpoint', 'continueQueue', 'deleteDecisionTodo']);
        assert.deepEqual([...USER_NOTIFICATIONS_NAVIGATE_TYPES].sort(), ['answer', 'bringToFront', 'openAnswer', 'openAsk', 'openQa', 'openReleaseExplorer', 'revealTodo']);
        for (const t of USER_NOTIFICATIONS_NAVIGATE_TYPES) { assert.ok(!USER_NOTIFICATIONS_REMOTE_MESSAGES.includes(t), `${t} never reaches the session`); }
    });

    test('UNR-4: the navigation', () => {
        const ask = row('e1', { type: 'askOpened', state: 'open', key: 'ask-7', kind: 'question', windowId: 'w2' });
        assert.equal(notificationNavigateUrl({ type: 'answer', id: 'e1' }, ask), '/w/w2/qaPanel?ask=ask-7');
        assert.equal(notificationNavigateUrl({ type: 'openAsk', id: 'e1' }, ask), '/w/w2/qaPanel?ask=ask-7');
        assert.equal(notificationNavigateUrl({ type: 'answer', id: 'e2' }, { ...ask, kind: 'mdBrowser' }), '/w/w2/markdownBrowser?ask=ask-7');
        assert.equal(notificationNavigateUrl({ type: 'answer', id: 'e1' }, { ...ask, state: 'answered' }), undefined, 'answered: nothing to open');
        const todo = row('e3', { type: 'userTodo', state: 'open', todo: { quest: 'q1', id: 'x1_akss' } });
        assert.equal(notificationNavigateUrl({ type: 'answer', id: 'e3' }, todo), '/w/all/questTodoPanel?quest=q1&todo=x1_akss');
        assert.equal(notificationNavigateUrl({ type: 'openAnswer', id: 'e4' }, row('e4', { type: 'answer', key: 'ans-1' })), '/w/all/qaPanel?answer=ans-1');
        assert.equal(notificationNavigateUrl({ type: 'openQa', tab: 'attention' }, undefined), '/w/all/qaPanel?tab=attention');
        assert.equal(notificationNavigateUrl({ type: 'openQa', tab: 'nonsense' }, undefined), '/w/all/qaPanel?tab=questions');
        assert.equal(notificationNavigateUrl({ type: 'revealTodo', quest: 'q1', id: 'x2' }, undefined), '/w/all/questTodoPanel?quest=q1&todo=x2');
        assert.equal(notificationNavigateUrl({ type: 'bringToFront', windowId: 'w2' }, undefined), undefined);
        assert.equal(notificationNavigateUrl({ type: 'openReleaseExplorer', release: 'p@1.0.0' }, undefined), undefined);
        assert.equal(notificationNavigateUrl({ type: 'answer', id: 'gone' }, undefined), undefined, 'a row no longer listed');
    });
});
