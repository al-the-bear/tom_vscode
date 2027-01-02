/**
 * The remote navigation model (src/utils/remoteNav.ts).
 *
 *   RNV-1 a window's tabs and URLs, with and without a quest; the machine-wide pages under `/w/all/`
 *   RNV-2 the URL a run's state opens
 *   RNV-3 a window id resolved: open, its quest's one new window (reloaded), none, two live windows of the quest
 *   RNV-4 the header bar's model: title, active tab, badges, waiting elsewhere, note; a machine-wide page
 *   RNV-5 (rmcfollow16) a machine-wide page (the start page, Notifications) has the Q&A link: the Q&A page of the
 *         master window filtered to the workspace's quests (`/w/all/qaPanel?scope=workspace`); a window's page has its
 *         own Q&A tab instead
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { machineUrl, remoteNavModel, resolveRemoteWindow, runStateUrl, tabUrl, windowTabs, type RemoteWindowInfo } from '../remoteNav.js';

const W: RemoteWindowInfo[] = [
    { windowId: 'w1', quest: 'q1', workspace: 'ws', alive: true },
    { windowId: 'old', quest: 'q2', alive: false },
    { windowId: 'w2', quest: 'q2', alive: true },
    { windowId: 'w3', quest: 'q3', alive: true },
    { windowId: 'w4', quest: 'q3', alive: true },
    { windowId: 'nq', quest: 'default', workspace: 'scratch', alive: true },
];

describe('the remote navigation', () => {
    test('RNV-1: tabs and URLs', () => {
        assert.deepEqual(windowTabs({ windowId: 'w1', quest: 'q1' }).map((t) => [t.id, t.url]), [
            ['qa', '/w/w1/qaPanel'], ['asks', '/w/w1/markdownBrowser'], ['queue', '/w/w1/queueEditor'], ['todos', '/w/w1/questTodoPanel'],
        ]);
        assert.deepEqual(windowTabs({ windowId: 'nq', quest: 'default' }).map((t) => t.id), ['qa', 'asks', 'queue'], 'no quest: no Todos tab');
        assert.deepEqual(windowTabs({ windowId: 'x' }).map((t) => t.id), ['qa', 'asks', 'queue']);
        assert.equal(tabUrl('w1', 'qaPanel', { tab: 'questions', ask: 'a b', empty: '' }), '/w/w1/qaPanel?ask=a%20b&tab=questions');
        assert.equal(machineUrl('userNotifications', { row: 'e1' }), '/w/all/userNotifications?row=e1');
        assert.equal(machineUrl('questTodoPanel'), '/w/all/questTodoPanel');
    });

    test('RNV-2: a run state\'s URL', () => {
        assert.equal(runStateUrl('w1', 'r2', 'waiting for user', 'ask7'), '/w/w1/qaPanel?ask=ask7');
        assert.equal(runStateUrl('w1', 'r2', 'waiting for user'), '/w/w1/qaPanel?run=r2');
        assert.equal(runStateUrl('w1', 'r2', 'paused'), '/w/w1/queueEditor?run=r2');
        assert.equal(runStateUrl('w1', 'r2', undefined), '/w/w1/queueEditor?run=r2');
    });

    test('RNV-3: a window id resolved', () => {
        assert.deepEqual(resolveRemoteWindow('all', W), { kind: 'all' });
        assert.equal(resolveRemoteWindow('w1', W).kind, 'live');
        assert.deepEqual(resolveRemoteWindow('old', W), { kind: 'successor', window: W[2], from: 'old' });
        assert.deepEqual(resolveRemoteWindow('vanished', W, 'q2'), { kind: 'successor', window: W[2], from: 'vanished' }, 'the link\'s quest');
        assert.deepEqual(resolveRemoteWindow('vanished', W, 'q3'), { kind: 'gone', quest: 'q3' }, 'two windows of the quest: no single successor');
        assert.deepEqual(resolveRemoteWindow('vanished', W), { kind: 'gone' });
        assert.deepEqual(resolveRemoteWindow('vanished', W, 'default'), { kind: 'gone' });
    });

    test('RNV-4: the header bar\'s model', () => {
        const m = remoteNavModel({ window: W[0], panelId: 'queueEditor', waitingElsewhere: 3, badges: { qa: 2 }, note: 'The window was reloaded.' });
        assert.equal(m.home, '/');
        assert.equal(m.title, 'q1');
        assert.equal(m.quest, 'q1');
        assert.equal(m.workspace, 'ws');
        assert.deepEqual(m.tabs.map((t) => [t.id, t.active, t.badge]), [['qa', false, 2], ['asks', false, undefined], ['queue', true, undefined], ['todos', false, undefined]]);
        assert.equal(m.waitingElsewhere, 3);
        assert.equal(m.note, 'The window was reloaded.');
        assert.equal(remoteNavModel({ window: W[5], panelId: 'qaPanel' }).title, 'scratch', 'no quest: its workspace');
        const all = remoteNavModel({ panelId: 'userNotifications', waitingElsewhere: -1 });
        assert.deepEqual([all.title, all.tabs, all.waitingElsewhere], ['All windows', [], 0]);
    });

    test('RNV-5: the start page\'s Q&A link', () => {
        const start = remoteNavModel({ panelId: 'runsOverview' });
        assert.deepEqual(start.qa, { url: '/w/all/qaPanel?scope=workspace' });
        assert.equal(start.qa!.url, machineUrl('qaPanel', { scope: 'workspace' }));
        assert.deepEqual(remoteNavModel({ panelId: 'userNotifications' }).qa, start.qa, 'beside Notifications on every machine-wide page');
        assert.equal(remoteNavModel({ window: W[0], panelId: 'queueEditor' }).qa, undefined, 'a window\'s page has its Q&A tab');
    });
});
