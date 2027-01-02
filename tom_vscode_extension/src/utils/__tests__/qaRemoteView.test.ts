/**
 * The Q&A editor on the remote (src/utils/qaRemoteView.ts).
 *
 *   QRV-1 the allow-list: the messages handled as in the editor, the ask cards' answers, approvals and plans, Add todo;
 *         the confirmed deletes and Stop of a remote run are in it, the page-only copies and the navigating types are not
 *   QRV-2 the navigating types: an MD Browser ask (`showAsk` by its entry, a card's `reveal` by its id) to its window's
 *         Asks tab, a todo link to the Todos page, a Markdown file to the remote MD Browser; another file, an ask no
 *         longer open and `bringToFront` answer "only at the desk" (undefined)
 *   QRV-3 the URL: a window's page on its quest, a machine-wide page on every quest, `?quest` winning; `?ask`,
 *         `?answer`, `?todo`, `?attention`, `?tab`
 *   QRV-5 (rmcfollow16) `?scope=workspace` (the start page's Q&A link) starts on the workspace's quests, `?scope=all` on
 *         every quest; a quest named in the URL or the window's quest wins; another scope is ignored
 *   QRV-4 the remote additions to the state (`remote`, the copy texts of the entry in view, the remote runs kept) and
 *         the inbox note
 */

/* eslint-disable @typescript-eslint/naming-convention -- item ids as keys */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    QA_CONFIRMED_MESSAGES, QA_NAVIGATE_TYPES, QA_PAGE_ONLY_MESSAGES, QA_REMOTE_MESSAGES, inboxNote, qaNavigateUrl, qaPageStart, remoteStateAdditions,
    type QaNavigateDeps,
} from '../qaRemoteView.js';

const deps: QaNavigateDeps = {
    askWindow: ({ key, id }) => (key === 'q1|q-md-5' || id === 'md-5' ? { windowId: 'w2', askId: 'md-5' } : undefined),
    fileOf: (href) => (href === 'tomai-file:review' ? 'ideas/x/review.md' : href === 'tomai-file:code' ? 'src/a.ts' : undefined),
};

describe('the Q&A editor on the remote', () => {
    test('QRV-1: the allow-list', () => {
        for (const t of ['ready', 'tab', 'search', 'filter', 'select', 'answerAsk', 'submit', 'answers', 'choice', 'moreDetails', 'picker', 'writeDecision',
            'releaseDecisions', 'skipDecisions', 'answerPrompt', 'sendSuggestedPrompt', 'dismissSuggested', 'entryAction', 'attentionAction', 'attentionDismiss',
            'markUnread', 'delete', 'deleteRead', 'attentionStop', 'deleteTodo', 'deleteAll', 'approval', 'plan', 'addSuggested', 'addTodo']) {
            assert.ok(QA_REMOTE_MESSAGES.includes(t), `${t} allowed`);
        }
        for (const t of QA_CONFIRMED_MESSAGES) { assert.ok(QA_REMOTE_MESSAGES.includes(t), `${t}: confirmed, so allowed`); }
        for (const t of [...QA_PAGE_ONLY_MESSAGES, ...QA_NAVIGATE_TYPES]) { assert.ok(!QA_REMOTE_MESSAGES.includes(t), `${t} not sent to the handler`); }
        assert.deepEqual([...QA_NAVIGATE_TYPES].sort(), ['bringToFront', 'openFileLink', 'reveal', 'revealTodo', 'showAsk']);
    });

    test('QRV-2: the navigating types', () => {
        assert.equal(qaNavigateUrl({ type: 'showAsk', key: 'q1|q-md-5' }, deps), '/w/w2/markdownBrowser?ask=md-5');
        assert.equal(qaNavigateUrl({ type: 'reveal', id: 'md-5' }, deps), '/w/w2/markdownBrowser?ask=md-5');
        assert.equal(qaNavigateUrl({ type: 'reveal', id: 'gone' }, deps), undefined, 'an ask no longer open');
        assert.equal(qaNavigateUrl({ type: 'revealTodo', quest: 'q1', id: 'x1_akss-a' }, deps), '/w/all/questTodoPanel?quest=q1&todo=x1_akss-a');
        assert.equal(qaNavigateUrl({ type: 'revealTodo', quest: 'q1', id: ' ' }, deps), undefined);
        assert.equal(qaNavigateUrl({ type: 'openFileLink', href: 'tomai-file:review' }, deps), '/w/all/markdownBrowser?file=ideas%2Fx%2Freview.md');
        assert.equal(qaNavigateUrl({ type: 'openFileLink', href: 'tomai-file:code' }, deps), undefined, 'not Markdown: only at the desk');
        assert.equal(qaNavigateUrl({ type: 'bringToFront', windowId: 'w2' }, deps), undefined);
    });

    test('QRV-3: the URL', () => {
        assert.deepEqual(qaPageStart('w2', 'q2', {}), { tab: 'questions', filter: { scope: 'selected', selected: ['q2'] } });
        assert.deepEqual(qaPageStart('all', 'q2', {}), { tab: 'questions', filter: { scope: 'all', selected: [] } });
        assert.deepEqual(qaPageStart('w2', 'default', {}).filter, { scope: 'all', selected: [] }, 'a window without a quest');
        assert.deepEqual(qaPageStart('all', undefined, { quest: 'q3' }).filter, { scope: 'selected', selected: ['q3'] });
        assert.deepEqual(qaPageStart('w2', 'q2', { ask: 'ask-77', tab: 'answers' }), { tab: 'questions', filter: { scope: 'selected', selected: ['q2'] }, askId: 'ask-77' });
        assert.deepEqual(qaPageStart('all', undefined, { answer: 'a1' }), { tab: 'answers', filter: { scope: 'all', selected: [] }, selectedKey: 'a1' });
        assert.deepEqual(qaPageStart('all', undefined, { quest: 'q1', todo: 'x1' }), { tab: 'decisions', filter: { scope: 'selected', selected: ['q1'] }, selectedKey: 'q1|x1' });
        assert.deepEqual(qaPageStart('all', undefined, { todo: 'q1/x1' }), { tab: 'decisions', filter: { scope: 'selected', selected: ['q1'] }, selectedKey: 'q1|x1' }, 'a push names <quest>/<id>');
        assert.equal(qaPageStart('all', undefined, { attention: '' }).tab, 'attention');
        assert.equal(qaPageStart('all', undefined, { tab: 'suggested' }).tab, 'suggested');
        assert.equal(qaPageStart('all', undefined, { tab: 'nonsense' }).tab, 'questions');
    });

    test('QRV-4: the remote additions and the inbox note', () => {
        assert.deepEqual(remoteStateAdditions(false, { prompts: [{ text: 'x' }] }), { remote: false });
        assert.deepEqual(remoteStateAdditions(true, { prompts: [{ label: 'Next', text: 'Do it' }], todos: [{ id: 't', record: 'id: t\n' }] }), { remote: true, copy: { prompts: ['Do it'], records: ['id: t\n'] }, attentionRuns: {} });
        assert.deepEqual(remoteStateAdditions(true, null), { remote: true, copy: { prompts: [], records: [] }, attentionRuns: {} });
        assert.deepEqual((remoteStateAdditions(true, null, [{ id: 'att-1', state: 'running' } as never]) as never as { attentionRuns: unknown }).attentionRuns, { 'att-1': { id: 'att-1', state: 'running' } }, 'the runs kept, by item');
        assert.equal(inboxNote('q2'), 'queued in the inbox of q2; it runs when a window of q2 is opened — no window is open now');
    });

    test('QRV-5: the scope in the URL', () => {
        assert.deepEqual(qaPageStart('all', undefined, { scope: 'workspace' }), { tab: 'questions', filter: { scope: 'workspace', selected: [] } });
        assert.deepEqual(qaPageStart('all', undefined, { scope: 'all' }).filter, { scope: 'all', selected: [] });
        assert.deepEqual(qaPageStart('all', undefined, { scope: 'workspace', tab: 'decisions' }), { tab: 'decisions', filter: { scope: 'workspace', selected: [] } });
        assert.deepEqual(qaPageStart('all', undefined, { scope: 'workspace', quest: 'q3' }).filter, { scope: 'selected', selected: ['q3'] }, 'a named quest wins');
        assert.deepEqual(qaPageStart('w2', 'q2', { scope: 'workspace' }).filter, { scope: 'selected', selected: ['q2'] }, 'a window\'s quest wins');
        assert.deepEqual(qaPageStart('all', undefined, { scope: 'selected' }).filter, { scope: 'all', selected: [] }, 'another scope is ignored');
    });
});
