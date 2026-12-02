/**
 * Chat sends in the prompt queue (src/utils/chatQueueItems.ts and its wiring).
 *
 *   CQ-1 a chat send becomes a `chat` item (anthropic, the profile and session it ran with, its source);
 *        finishing it makes it `chat-sent` with the answer, or with the error
 *   CQ-2 a `chat` item that can no longer report back is settled as `chat-sent` with a note: an older one
 *        of this window whose send no longer runs, one of a window that is gone, one of no window; a send
 *        still running in this window (a send and an update can run at once) or in another live window, and
 *        `chat-sent` items, are left alone
 *   CQ-3 the queue ignores chat items: no path that picks, sends, retries or counts pending items
 *        names the chat statuses, and the queue's storage, crash recovery, Clear sent, trimming and
 *        listQueue's "without sent" treat `chat-sent` like `sent`
 *   CQ-4 both chat send paths (the panel's Send and runAnthropicSend) record the item around the send
 *   CQ-5 runAnthropicSend (no session picker: editor, todo panel, Telegram) uses `chat` unless the caller names
 *        a session — only the assist runs do (Grill me / Explain on questions and decisions, their temporary
 *        session, through services/assistLiveDeps.ts); the panel's Send uses the
 *        session picked in the panel
 *   CQ-6 a note after the turn (an assist's closing answer, vscimpb63): it goes under the item's answer behind a
 *        rule, is the answer when there was none, an empty note changes nothing; runAnthropicSend answers the
 *        item's id, the manager's noteChatItem adds it to a chat item only and logs it to the queue channel
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
    CHAT_NOT_FINISHED_ERROR, CHAT_SENT_STATUS, CHAT_STATUS, appendChatItemNote, finishChatItem, isChatStatus, newChatItem, settleRunningChatItems,
} from '../chatQueueItems.js';

const ROOT = join(__dirname, '..', '..', '..');
const src = (...p: string[]): string => readFileSync(join(ROOT, 'src', ...p), 'utf-8');
const NOW = new Date('2026-11-07T12:00:00Z');

describe('chat sends in the prompt queue', () => {
    test('CQ-1: new and finished', () => {
        const item = newChatItem({ id: 'c1', text: 'Hello', profileId: 'opus', session: 'chat', source: 'panel', windowId: 'w1', now: NOW });
        assert.equal(item.status, CHAT_STATUS);
        assert.equal(item.transport, 'anthropic');
        assert.equal(item.anthropicProfileId, 'opus');
        assert.equal(item.session, 'chat');
        assert.equal(item.chatSource, 'panel');
        assert.equal(item.chatWindowId, 'w1');
        assert.equal(item.originalText, 'Hello');
        assert.equal(item.createdAt, NOW.toISOString());
        finishChatItem(item, { answerText: 'Hi there' });
        assert.equal(item.status, CHAT_SENT_STATUS);
        assert.equal(item.answerText, 'Hi there');
        assert.equal(item.error, undefined);
        const failed = newChatItem({ id: 'c2', text: 'x', session: 'chat', source: 'editor', windowId: 'w1', now: NOW });
        finishChatItem(failed, { error: 'overloaded' });
        assert.equal(failed.status, CHAT_SENT_STATUS);
        assert.equal(failed.error, 'overloaded');
        assert.ok(isChatStatus('chat') && isChatStatus('chat-sent') && !isChatStatus('sent') && !isChatStatus(undefined));
    });

    test('CQ-2: running items left over are settled', () => {
        const items = [
            { id: 'own-old', status: 'chat', chatWindowId: 'me' },
            { id: 'sent', status: 'chat-sent', chatWindowId: 'gone', answerText: 'kept' },
            { id: 'queued', status: 'pending' },
            { id: 'own-new', status: 'chat', chatWindowId: 'me' },
            { id: 'other-live', status: 'chat', chatWindowId: 'other' },
            { id: 'other-gone', status: 'chat', chatWindowId: 'gone' },
            { id: 'no-window', status: 'chat' },
        ] as Array<{ id: string; status: string; error?: string; chatWindowId?: string }>;
        const live = new Set(['me', 'other']);
        assert.equal(settleRunningChatItems(items, { ownWindowId: 'me', liveWindowIds: live, keepId: 'own-new' }), 3);
        assert.deepEqual(items.map((i) => i.status), ['chat-sent', 'chat-sent', 'pending', 'chat', 'chat', 'chat-sent', 'chat-sent']);
        assert.equal(items[0].error, CHAT_NOT_FINISHED_ERROR);
        assert.equal(items[1].error, undefined, 'a finished item is left alone');
        assert.equal(settleRunningChatItems(items, { ownWindowId: 'me', liveWindowIds: live }), 1, 'without keepId this window\'s own goes too');
        assert.equal(items[4].status, 'chat', 'another live window\'s send is never touched');
        const running = [
            { id: 'own-running', status: 'chat', chatWindowId: 'me' },
            { id: 'own-ended', status: 'chat', chatWindowId: 'me' },
        ] as Array<{ id: string; status: string; error?: string; chatWindowId?: string }>;
        assert.equal(settleRunningChatItems(running, { ownWindowId: 'me', liveWindowIds: live, keepId: 'new', isActive: (id) => id === 'own-running' }), 1);
        assert.deepEqual(running.map((i) => i.status), ['chat', 'chat-sent'], 'a send still running in this window is not stale');
    });

    test('CQ-3: the queue ignores them', () => {
        const qm = src('managers', 'promptQueueManager.ts');
        assert.match(qm, /export type QueuedPromptStatus = [^;]*'chat' \| 'chat-sent'/);
        // The paths that pick work select their own statuses; none of them may name a chat status.
        for (const m of qm.matchAll(/status === '(chat|chat-sent)'/g)) {
            const at = qm.lastIndexOf('\n    ', m.index ?? 0);
            assert.fail(`a queue path names ${m[1]} near: ${qm.slice(at, (m.index ?? 0) + 40)}`);
        }
        assert.match(qm, /addChatItem\(/);
        assert.match(qm, /completeChatItem\(/);
        assert.match(qm, /settleRunningChatItems\(this\._items, \{ ownWindowId/, 'startup and a new chat send settle stale chat items');
        assert.match(qm, /clearByStatus\(status: QueuedPromptStatus, run\?: string\)[\s\S]{0,400}CHAT_SENT_STATUS/, 'Clear sent also clears chat-sent');
        assert.match(src('storage', 'queueFileStorage.ts'), /'chat' \| 'chat-sent'/);
        assert.match(src('storage', 'queueFileStorage.ts'), /status === 'sent' \|\| e\.doc\.meta\.status === 'chat-sent'/);
        assert.match(src('tools', 'prompt-queue-tools.ts'), /includeSent \|\| \(i\.status !== 'sent' && i\.status !== 'chat-sent'\)/);
    });

    test('CQ-4: both send paths record the item', () => {
        assert.match(src('handlers', 'sendToChatRouter.ts'), /trackChatSend\(/);
        assert.match(src('handlers', 'chatPanel-handler.ts'), /trackChatSend\(/);
    });

    test('CQ-5: the session of a send', () => {
        const router = src('handlers', 'sendToChatRouter.ts');
        const send = router.slice(router.indexOf('export async function runAnthropicSend'));
        assert.doesNotMatch(send.slice(0, 4000), /chatSessionFor\(/, 'no session picker: always chat');
        assert.match(send.slice(0, 4000), /let targetSession = opts\?\.session \|\| ANTHROPIC_CHAT_SESSION_KEY;/, 'chat unless the caller names a session');
        assert.match(send, /const sessionKey = targetSession;/, '(or a free session chosen when it was busy)');
        // The callers that name one: the assist run's temporary session, and the todo panel's own session (vscimpb60d).
        // (The assist runs send through the host port `chatSend`, handlers/hostPortsLive.ts.)
        const callers = ['handlers/hostPortsLive.ts', 'handlers/markdownBrowser-handler.ts', 'handlers/questTodoPanel-handler.ts', 'handlers/telegram-cmd-handlers.ts', 'handlers/sendToChatRouter.ts']
            .filter((f) => /runAnthropicSend\(\w+, [^)]*\{[^}]*\bsession\b/.test(src(...f.split('/'))));
        assert.deepEqual(callers, ['handlers/hostPortsLive.ts', 'handlers/questTodoPanel-handler.ts'], 'the assist runs share the one send; the todo panel sends in its own session');
    });

    test('CQ-6: a note after the turn', () => {
        const item = newChatItem({ id: 'c6', text: 'grill', session: 'tmp-1', source: 'Grill me (DP-19)', windowId: 'w', now: NOW });
        finishChatItem(item, { answerText: 'Proposal written under DP-19.' });
        appendChatItemNote(item, '  ');
        assert.equal(item.answerText, 'Proposal written under DP-19.', 'an empty note changes nothing');
        appendChatItemNote(item, 'Grill me: the proposed answer to DP-19 is written into a.md, line 12.');
        assert.equal(item.answerText, 'Proposal written under DP-19.\n\n---\n\nGrill me: the proposed answer to DP-19 is written into a.md, line 12.');
        assert.equal(item.status, CHAT_SENT_STATUS);
        const bare = newChatItem({ id: 'c7', text: 'x', session: 's', source: 'x', windowId: 'w', now: NOW });
        finishChatItem(bare, {});
        appendChatItemNote(bare, 'left open');
        assert.equal(bare.answerText, 'left open');
        assert.match(src('handlers', 'sendToChatRouter.ts'), /onChatItem: \(itemId\) => \{ chatItemId = itemId; chatItemOfSend = itemId; setAnthropicSendChatItem\(slotSession, itemId\); opts\?\.onChatItem\?\.\(itemId\); \}/);
        assert.match(src('handlers', 'sendToChatRouter.ts'), /ok: true, answer: result\.text, \.\.\.\(chatItemId \? \{ chatItemId \} : \{\}\)/);
        assert.match(src('handlers', 'chatQueueTracking.ts'), /id = queue\.addChatItem\(send\);\s*opts\?\.onChatItem\?\.\(id\);/);
        const manager = src('managers', 'promptQueueManager.ts');
        assert.match(manager, /noteChatItem\(id: string, note: string\): boolean \{[\s\S]*?logQueue\(`Chat send \$\{id\}:[\s\S]*?if \(!item \|\| !isChatStatus\(item\.status\)\) \{ return false; \}[\s\S]*?appendChatItemNote/);
    });
});
