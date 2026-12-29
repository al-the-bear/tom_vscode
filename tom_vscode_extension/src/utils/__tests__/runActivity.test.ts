/**
 * What each run of a window is doing (vscimpb123, src/utils/runActivity.ts).
 *
 *   RA-1 each state alone: waiting for user (an interaction, a decision-needed item), waiting for event, waiting on
 *        task, running (sending; pending with auto-send on), paused, idle
 *   RA-2 the most specific wins: user > interrupted > event > task > running > paused > idle
 *   RA-7 an item held for continuation or soft-interrupted (requested or held) makes the run interrupted, not running;
 *        a walk paused between iterations (sending, no answer in flight, its run paused) is paused, one with its
 *        answer in flight still running
 *   RA-3 only the run's own items and interactions count; process-move markers are no pending work
 *   RA-4 the heartbeat entry: run, process, position (only with a process), subject, current, paused (its sending
 *        switched off, whatever state it shows); every run of the quest
 *   RA-5 tomAi_getQuestWindowStatus answers the window's `runs` as written
 *   RA-9 (heldlease1) a lane waiting for a lease waits for an event (not for the user), names the resource and its holder
 *        and carries the holder for RUNS' button; a held item that gave back its leases says so in its detail
 *   RA-10 (remote_control) the run entry's `activity` — the item sending now: its title, since when, its todo (a walk's
 *        current todo, a process item's, a single todo id), the last activity line of its turn shortened — absent
 *        while nothing sends; `failed` — the run's last failed item with its error; the activity line of each
 *        live-trail event kind; an entry of an older build without them reads as before
 *   RA-6 the RUNS view's grouping: this window first, then alive, then by quest; gone after 90 s, dropped after 10
 *        minutes; other hosts and windows without a heartbeat left out
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
    ACTIVITY_LINE_MAX, GONE_WINDOW_SHOWN_MS, RUN_STATE_PRECEDENCE, activityLineOf, lastFailedItem, runActivity, runActivityEntries, runsOverviewWindows, turnActivity,
    type RunActivityEntry, type RunActivityItem,
} from '../runActivity.js';
import { buildQuestWindowStatus, type WindowStateInput } from '../questWindowStatus.js';

const item = (id: string, status: string, extra: Partial<RunActivityItem> = {}): RunActivityItem =>
    ({ id, status, run: 'r1', originalText: `prompt ${id}`, ...extra });
const ask = { run: 'r1', title: 'Which option?' };
const WAIT = { reason: 'pub.dev limit', until: '14:20' };
const TASKS = { items: [{ id: 't1', description: 'npm test' }] };

describe('the run state', () => {
    test('RUAC-1: each state alone', () => {
        assert.deepEqual(runActivity('r1', [], [ask], false), { state: 'waiting for user', detail: 'Which option?', pending: 0 });
        assert.equal(runActivity('r1', [item('a', 'decision-needed')], [], false).state, 'waiting for user');
        assert.match(runActivity('r1', [item('a', 'decision-needed')], [], false).detail!, /^todo decisions: prompt a/);
        assert.deepEqual(runActivity('r1', [item('a', 'sending', { waitingFor: WAIT })], [], false), { state: 'waiting for event', detail: 'pub.dev limit (until 14:20)', pending: 0 });
        assert.deepEqual(runActivity('r1', [item('a', 'sending', { backgroundWait: TASKS })], [], false), { state: 'waiting on task', detail: 'npm test', pending: 0 });
        assert.deepEqual(runActivity('r1', [item('a', 'sending'), item('b', 'pending')], [], false), { state: 'running', detail: 'prompt a', pending: 1 });
        assert.deepEqual(runActivity('r1', [item('b', 'pending')], [], false), { state: 'running', detail: '1 pending, about to be sent', pending: 1 });
        assert.deepEqual(runActivity('r1', [item('b', 'pending'), item('c', 'pending')], [], true), { state: 'paused', detail: '2 pending', pending: 2 });
        assert.deepEqual(runActivity('r1', [item('d', 'sent'), item('e', 'staged')], [], false), { state: 'idle', pending: 0 });
    });

    test('RUAC-2: the most specific wins', () => {
        assert.deepEqual([...RUN_STATE_PRECEDENCE], ['waiting for user', 'interrupted', 'waiting for event', 'waiting on task', 'running', 'paused', 'idle']);
        const all = [item('a', 'sending', { waitingFor: WAIT, backgroundWait: TASKS }), item('b', 'pending')];
        assert.equal(runActivity('r1', all, [ask], true).state, 'waiting for user');
        assert.equal(runActivity('r1', all, [], true).state, 'waiting for event');
        assert.equal(runActivity('r1', [item('a', 'sending', { backgroundWait: TASKS })], [], true).state, 'waiting on task');
        assert.equal(runActivity('r1', [item('a', 'sending', { awaitingAnswer: true })], [], true).state, 'running', 'a sending item of a paused run runs while its answer is in flight');
        const many = runActivity('r1', [], [ask, { run: 'r1', title: 'Approve?' }, { run: 'r1', title: 'Plan' }], false);
        assert.equal(many.detail, 'Which option?; Approve? (+1 more)');
    });

    test('RUAC-3: only the run\'s own items count', () => {
        const items = [item('a', 'sending', { run: 'r2' }), item('b', 'pending', { run: undefined, processRun: { run: 'r1' } }), item('m', 'pending', { processMove: { to: 'x' } })];
        assert.deepEqual(runActivity('r1', items, [{ run: 'r2', title: 'not mine' }], false), { state: 'running', detail: '1 pending, about to be sent', pending: 1 });
        assert.equal(runActivity('default', [item('x', 'sending', { run: undefined })], [], false).state, 'running', 'an item without a run is default\'s');
    });

    test('RUAC-4: the heartbeat entry', () => {
        const entries = runActivityEntries([
            { run: 'default', process: '', position: '', current: false },
            { run: 'r1', process: 'tom_specs', position: 'phase2 › step3', subject: 'the SBP', current: true },
        ], [item('a', 'sending')], [], ['default']);
        assert.deepEqual(entries, [
            { run: 'default', state: 'paused', detail: '0 pending', pending: 0, paused: true },
            { run: 'r1', process: 'tom_specs', position: 'phase2 › step3', subject: 'the SBP', current: true, state: 'running', detail: 'prompt a', pending: 0, activity: { item: 'a', title: 'prompt a' } },
        ]);
    });

    test('RUAC-5: tomAi_getQuestWindowStatus answers the runs', () => {
        const runs = runActivityEntries([{ run: 'r1', process: 'p', position: 's', current: true }], [], [ask], []);
        const state: WindowStateInput = { windowId: 'w1_m1', workspace: 'q', activeQuest: 'q', host: 'h', heartbeat: new Date(1000).toISOString(), runs };
        const answer = buildQuestWindowStatus({ states: [state], sessionsOf: () => [], config: undefined, noApiKey: new Set(), thisHost: 'h', thisMachine: 'm1', thisWindowId: 'w1_m1', nowMs: 2000 });
        assert.deepEqual(answer.windows[0].runs, runs);
        assert.equal(answer.windows[0].runs![0].state, 'waiting for user');
    });

    test('RUAC-6: the run card\'s collaboration part (07_cex3)', () => {
        const card = { group: 'default', role: 'supervisor', supervises: [{ group: 'default' }, { group: 'app@1.2.0/q', parent: 'app@1.2.0' }], openExchanges: 2, currentTodo: 't1', leasesHeld: 3 };
        const [r1, r2] = runActivityEntries([{ run: 'r1' }, { run: 'r2' }], [], [], [], { agentCard: (run) => (run === 'r1' ? card : undefined) });
        assert.deepEqual(r1.agent, card, 'home group, role, supervised groups with parents, open exchanges, current todo, leases');
        assert.equal(r2.agent, undefined, 'a run outside every group carries none');
    });
});

describe('interrupted and paused between iterations', () => {
    test('RUAC-7: what does not go on by itself', () => {
        const pending = item('p', 'pending');
        const held = runActivity('r1', [item('a', 'interrupted'), pending], [], false);
        assert.deepEqual([held.state, held.pending], ['interrupted', 1], 'held for continuation, with items pending and auto-send on: not running');
        assert.match(held.detail ?? '', /resends when the run is resumed/);
        const requested = runActivity('r1', [item('a', 'sending', { awaitingAnswer: true, softInterrupt: { requestedAt: 1 } })], [], false);
        assert.deepEqual([requested.state, /stops at the next hold point/.test(requested.detail ?? '')], ['interrupted', true], 'a soft interrupt requested');
        const atHold = runActivity('r1', [item('a', 'sending', { softInterrupt: { requestedAt: 1, heldAt: 2 } })], [], false);
        assert.match(atHold.detail ?? '', /held at a hold point/);
        assert.equal(runActivity('r1', [item('a', 'interrupted')], [ask], false).state, 'waiting for user', 'a question still comes first');
        const between = runActivity('r1', [item('w', 'sending', { awaitingAnswer: false }), pending], [], true);
        assert.deepEqual([between.state, /^between iterations: /.test(between.detail ?? ''), between.pending], ['paused', true, 1], 'a walk paused between iterations');
        assert.equal(runActivity('r1', [item('w', 'sending', { awaitingAnswer: true })], [], true).state, 'running', 'its answer still in flight: running, it pauses after');
        assert.equal(runActivity('r1', [item('w', 'sending', { awaitingAnswer: false })], [], false).state, 'running', 'auto-send on: it goes on by itself');
    });
});

describe('the RUNS view', () => {
    test('RUAC-8: windows grouped, gone ones shown then dropped', () => {
        const now = 100 * 60_000;
        const beat = (agoMs: number) => new Date(now - agoMs).toISOString();
        const runs = [{ run: 'default', state: 'idle' as const, pending: 0 }];
        const states = [
            { windowId: 'old_m1', activeQuest: 'a', heartbeat: beat(GONE_WINDOW_SHOWN_MS + 1000), runs },
            { windowId: 'gone_m1', activeQuest: 'a', heartbeat: beat(120_000), runs },
            { windowId: 'b_m1', activeQuest: 'b', heartbeat: beat(10_000), runs },
            { windowId: 'a_m1', activeQuest: 'a', heartbeat: beat(10_000), runs },
            { windowId: 'me_m1', activeQuest: 'z', heartbeat: beat(5_000), runs },
            { windowId: 'other_m2', activeQuest: 'a', heartbeat: beat(1_000), runs },
            { windowId: 'remote_m1', host: 'elsewhere', activeQuest: 'a', heartbeat: beat(1_000), runs },
            { windowId: 'nobeat_m1', activeQuest: 'a' },
        ];
        const windows = runsOverviewWindows(states, { nowMs: now, thisWindowId: 'me_m1', thisHost: 'here', thisMachine: 'm1', staleMs: 90_000 });
        assert.deepEqual(windows.map((w) => [w.windowId, w.quest, w.alive, w.isThisWindow]), [
            ['me_m1', 'z', true, true],
            ['a_m1', 'a', true, false],
            ['b_m1', 'b', true, false],
            ['gone_m1', 'a', false, false],
        ]);
        assert.equal(windows[3].heartbeatAgeSeconds, 120);
        assert.deepEqual(windows[0].runs, runs);
    });

    test('RUAC-11: without thisWindowId (the remote Start Page): no window pinned, variant and reload carried', () => {
        const now = Date.parse('2026-12-26T12:00:00.000Z');
        const beat = (ago: number): string => new Date(now - ago).toISOString();
        const states = [
            { windowId: 'me_m1', activeQuest: 'z', heartbeat: beat(5_000), variant: 'vscode', build: { reloadNeeded: true } },
            { windowId: 'a_m1', activeQuest: 'a', heartbeat: beat(10_000) },
        ];
        const windows = runsOverviewWindows(states, { nowMs: now, thisHost: 'here', thisMachine: 'm1', staleMs: 90_000 });
        assert.deepEqual(windows.map((w) => [w.windowId, w.isThisWindow]), [['a_m1', false], ['me_m1', false]], 'ordered by quest, none on top');
        assert.deepEqual([windows[1].variant, windows[1].reloadNeeded], ['vscode', true]);
        assert.deepEqual([windows[0].variant, windows[0].reloadNeeded], [undefined, undefined]);
    });
});

describe('leases in the run state (heldlease1)', () => {
    test('RUAC-9: a lease wait and a held item that gave its leases back', () => {
        const holder = { resource: 'git://github.com/o/app#tac/', machine: 'mbp', window: 'w-9', quest: 'ai_runtime', run: 'default', item: 'e917ee7c-aaaa' };
        const waiting = runActivity('r1', [item('a', 'todo-blocked', { blockedOn: '⏳ waiting for leases', leaseWork: { wait: { text: 'waiting for leases', holders: [holder] } } })], [], false);
        assert.equal(waiting.state, 'waiting for event', 'a lease wait goes on by itself');
        assert.equal(waiting.detail, 'waiting for lease git://github.com/o/app#tac/ held by ai_runtime/default (item e917ee7c) on mbp');
        assert.deepEqual(waiting.leaseHolder, holder, 'the holder, for the button that opens its run');
        const noHolder = runActivity('r1', [item('a', 'todo-blocked', { leaseWork: { wait: { text: 'waiting for leases: o/app: offline' } } })], [], false);
        assert.deepEqual([noHolder.state, noHolder.detail, noHolder.leaseHolder], ['waiting for event', 'waiting for leases: o/app: offline', undefined]);
        const held = runActivity('r1', [item('b', 'todo-blocked', { blockedOn: 'todo h2 waits for hx', leaseWork: { givenBack: { resources: ['git://github.com/o/app#grp/'], reason: 'todo h2 waits for hx' } } })], [], false);
        assert.equal(held.state, 'waiting for user');
        assert.equal(held.detail, 'blocked: todo h2 waits for hx — gave back leases git://github.com/o/app#grp/, claimed again when it resumes');
        const decision = runActivity('r1', [item('c', 'decision-needed', { leaseWork: { givenBack: { resources: ['x'], reason: 'a decision' } } })], [], false);
        assert.match(decision.detail ?? '', /gave back leases x/);
    });
});

describe('what a run is doing in detail (remote_control)', () => {
    test('RUAC-10: activity and failed', () => {
        const long = 'x'.repeat(300);
        const items: RunActivityItem[] = [
            item('old', 'error', { originalText: 'first failure', error: '400 bad request' }),
            item('s1', 'sending', {
                originalText: 'Build the parser\nin small steps', sentAt: '2026-12-25T11:58:00.000Z', repeatTodoId: 'gm1_x',
                lastActivity: { line: `tool ${long}`, at: '2026-12-25T11:59:30.000Z' },
            }),
            item('e2', 'error', { originalText: 'the second one', error: 'the transport broke' }),
            item('p1', 'pending'),
        ];
        const activity = turnActivity('r1', items)!;
        assert.deepEqual({ ...activity, line: undefined }, { item: 's1', title: 'Build the parser in small steps', since: '2026-12-25T11:58:00.000Z', todo: 'gm1_x', line: undefined, lineAt: '2026-12-25T11:59:30.000Z' });
        assert.equal(activity.line!.length, ACTIVITY_LINE_MAX, 'the line shortened');
        assert.ok(activity.line!.endsWith('…'));
        assert.deepEqual(lastFailedItem('r1', items), { item: 'e2', title: 'the second one', reason: 'the transport broke' }, 'the last failed item');
        // The todo from a process item, a single todo id; none for a walk pattern.
        assert.equal(turnActivity('r1', [item('a', 'sending', { process: { id: 'todo_main', todo: 't9' } })])?.todo, 't9');
        assert.equal(turnActivity('r1', [item('a', 'sending', { todoIdPattern: 'n4' })])?.todo, 'n4');
        assert.equal(turnActivity('r1', [item('a', 'sending', { todoIdPattern: 'gm*' })])?.todo, undefined);
        assert.equal(turnActivity('r1', [item('a', 'pending')]), undefined, 'nothing sends');
        assert.equal(turnActivity('r1', [item('a', 'sending', { run: 'r2' })]), undefined, 'another run\'s item');
        assert.equal(lastFailedItem('r1', [item('a', 'sent')]), undefined);
        // In the entries.
        const [entry] = runActivityEntries([{ run: 'r1' }], items, [], []);
        assert.equal(entry.activity?.item, 's1');
        assert.deepEqual(entry.failed, { item: 'e2', title: 'the second one', reason: 'the transport broke' });
        const [idle] = runActivityEntries([{ run: 'r1' }], [item('a', 'sent')], [], []);
        assert.equal('activity' in idle || 'failed' in idle, false, 'absent when nothing sends and nothing failed');
        // The activity lines.
        assert.equal(activityLineOf({ kind: 'toolCall', toolName: 'tomAi_readFile' }), 'tool tomAi_readFile');
        assert.equal(activityLineOf({ kind: 'assistant', text: 'I read the\nfile first.' }), 'writing: I read the file first.');
        assert.equal(activityLineOf({ kind: 'thinking' }), 'thinking');
        assert.equal(activityLineOf({ kind: 'retry', message: 'overloaded' }), 'retry: overloaded');
        assert.equal(activityLineOf({ kind: 'prompt' }), 'prompt sent');
        assert.equal(activityLineOf({ kind: 'usage' }), undefined);
        assert.equal(activityLineOf({ kind: 'assistant', text: '  ' }), undefined);
        // An entry of an older build reads as before.
        const old = JSON.parse('{"run":"default","state":"running","detail":"x","pending":0}') as RunActivityEntry;
        assert.equal(old.activity, undefined);
        assert.equal(old.failed, undefined);
    });
});
