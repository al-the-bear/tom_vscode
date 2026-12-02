/**
 * The control items of the prompt queue (vscimpb187; src/utils/queueControlItems.ts): the registry's rules, vscode-free.
 *
 *   CI-1 the kinds and their fields: a valid item of each kind; an unknown kind, a field the kind does not take, a
 *        run kind without its run, `run: '*'` on start / resume or with a quest, a notify without text, an unknown
 *        channel or urgency, and `process-move` (Proceed's own) are refused, each saying why
 *   CI-2 on disk: `control: {kind, …}` read and written; a process move as `control: {kind: process-move, move}`, the
 *        older `process-move` key read too (stored queues keep working); an unreadable control is no control
 *   CI-3 the labels and queue text: CONTROL · PAUSE RUN r2, INTERRUPT ALL RUNS (HARD), SILENCE, LIFT SILENCE, NOTIFY
 *        (telegram); controlOf / isControlItem take the process move for one of them
 *   CI-4 when each kind may run: a process move by the marker's rule (its Proceed run's items); any other kind when
 *        every item before it in its run is sent — one not done makes it wait (saying which), one in error holds it;
 *        other runs and chat sends do not count
 *   CI-5 notify: the placeholders of the item before it in its run (${quest} ${run} ${itemTitle} ${itemOutcome} and a
 *        todo's id / title / status), an unknown name left as it is; itemBefore skips other runs and chat sends
 *   CI-6 RUNS: a run a control item paused says who in its detail; a silenced window's paused runs say `silenced`;
 *        `busy` only while a turn is out and not at a hold point (held, waiting in tomAi_waitFor or for background
 *        work, between stages: not busy); notYetHeld lists the busy targets
 *   CI-7 the silence file (services/workspaceSilence.ts): written, read, removed; the restore record per quest
 *        (deduplicated, removed when empty); the banner `Silenced by <quest>/<run> since <time>`
 *   CI-8 window requests: `controlRun`, `silence` and `unsilence` reach their handlers; an unknown action is not
 *        carried out
 *
 * The kinds of vscimpb188:
 *
 *   CI-9  each kind with its fields valid; refused: a wait-todo without a todo or with a malformed one, a wait-run
 *         with neither run nor item or with item and quest, a barrier without a name or with a count below 2,
 *         wait-time with both or neither of at / minutes, a bad time or too many minutes, a set-variable without a
 *         value, a set-aspect without a choice, night-mode without on, proceed without a run, send-to-quest
 *         without quest or send, or with a quest inside send; `quest: "*"` only for set-aspect and night-mode
 *   CI-10 labels and queue texts of the new kinds; isWaitingControlKind
 *   CI-11 wait-time's end: `minutes` from now, `HH:MM` the next such time (today, else tomorrow), a date-time
 *         itself; its text `WAITING UNTIL hh:mm (in …)`; todoRef with and without a quest
 *   CI-12 the barrier rule: every lane of an open window reached (and `count`); a lane still to come holds it; a
 *         lane that went on after me counts, an older one does not; a gone window's lane is left out; the text
 *         `BARRIER name n/m`
 *   CI-13 a checkpoint in USER NOTIFICATIONS: open with Continue (window, item) until its `checkpoint-passed`,
 *         then answered (`continued`); the passed event is no row of its own
 *   CI-14 window requests: `setChatVariable`, `proceedRun` and `continueCheckpoint` reach their handlers
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    ALL_RUNS, barrierText, barrierVerdict, controlLabel, controlOf, controlText, controlVerdict, isControlItem, isWaitingControlKind, itemBefore,
    notYetHeld, readStoredControl, renderNotifyText, storedControl, todoRef, validateQueueControl, waitTimeText, waitTimeUntil,
    type BarrierParticipant, type ControlQueueItem, type QueueControl,
} from '../queueControlItems.js';
import { userNotificationRows } from '../userNotifications.js';
import type { NotificationEvent } from '../notificationEvents.js';
import { runActivityEntries, type RunActivityItem } from '../runActivity.js';
import {
    configureWorkspaceSilence, readSilenceRestore, readWorkspaceSilence, silenceBanner, writeSilenceRestore, writeWorkspaceSilence,
} from '../../services/workspaceSilence.js';
import { configureWindowRequests, sendWindowRequest, takeWindowRequests } from '../../services/windowRequests.js';

const ok = (raw: unknown): QueueControl => {
    const r = validateQueueControl(raw);
    assert.ok(r.ok, r.ok ? '' : r.error);
    return r.control;
};
const refused = (raw: unknown): string => {
    const r = validateQueueControl(raw);
    assert.equal(r.ok, false, JSON.stringify(raw));
    return r.ok ? '' : r.error;
};
const MOVE = { kind: 'proceed', label: 'Proceed', to: 'phase › step' } as const;

describe('control items: the registry', () => {
    test('CI-1: the kinds and their fields', () => {
        assert.deepEqual(ok({ kind: 'run-pause', run: 'r2' }), { kind: 'run-pause', run: 'r2' });
        assert.deepEqual(ok({ kind: 'run-interrupt', run: '*', hard: true }), { kind: 'run-interrupt', run: ALL_RUNS, hard: true });
        assert.deepEqual(ok({ kind: 'run-start', quest: 'q2', run: 'r1' }), { kind: 'run-start', run: 'r1', quest: 'q2' });
        assert.deepEqual(ok({ kind: 'run-resume', run: 'default' }), { kind: 'run-resume', run: 'default' });
        assert.deepEqual(ok({ kind: 'silence' }), { kind: 'silence' });
        assert.deepEqual(ok({ kind: 'unsilence' }), { kind: 'unsilence' });
        assert.deepEqual(ok({ kind: 'notify', text: ' done ', channel: 'telegram', urgency: 'warning', title: 'T' }),
            { kind: 'notify', text: 'done', title: 'T', channel: 'telegram', urgency: 'warning' });
        assert.match(refused({ kind: 'reboot' }), /Unknown control kind "reboot"; one of run-start, run-pause/);
        assert.match(refused({ kind: 'process-move', move: MOVE }), /queued by Proceed only/);
        assert.match(refused({ kind: 'run-pause', run: 'r1', text: 'x' }), /`text` makes no sense for a `run-pause` item; it takes `quest`, `run`/);
        assert.match(refused({ kind: 'notify', text: 'x', run: 'r1' }), /`run` makes no sense for a `notify` item/);
        assert.match(refused({ kind: 'unsilence', hard: true }), /`hard` makes no sense for a `unsilence` item; it takes nothing besides `kind`/);
        assert.match(refused({ kind: 'run-pause' }), /names its `run` \(`\*`: every run/);
        assert.match(refused({ kind: 'run-start', run: '*' }), /goes with `run-pause` and `run-interrupt` only/);
        assert.match(refused({ kind: 'run-pause', run: '*', quest: 'q2' }), /takes no `quest`/);
        assert.match(refused({ kind: 'run-pause', run: 'a b' }), /no run name/);
        assert.match(refused({ kind: 'notify', text: '  ' }), /needs its `text`/);
        assert.match(refused({ kind: 'notify', text: 'x', channel: 'pigeon' }), /Unknown channel "pigeon"/);
        assert.match(refused({ kind: 'notify', text: 'x', urgency: 'loud' }), /Unknown urgency "loud"/);
        assert.match(refused('silence'), /is an object/);
    });

    test('CI-2: on disk', () => {
        assert.deepEqual(readStoredControl({ kind: 'run-pause', run: 'r2' }, undefined), { control: { kind: 'run-pause', run: 'r2' } });
        assert.deepEqual(readStoredControl({ kind: 'process-move', move: MOVE }, undefined), { processMove: MOVE });
        assert.deepEqual(readStoredControl(undefined, MOVE), { processMove: MOVE }, 'the older `process-move` key');
        assert.deepEqual(readStoredControl({ kind: 'run-pause' }, undefined), {}, 'an unreadable control is none');
        assert.deepEqual(readStoredControl(undefined, undefined), {});
        assert.deepEqual(storedControl({ processMove: MOVE }), { kind: 'process-move', move: MOVE });
        assert.deepEqual(storedControl({ control: { kind: 'notify', text: 'hi', channel: 'vscode' } }), { kind: 'notify', text: 'hi', channel: 'vscode' });
        assert.equal(storedControl({}), undefined);
    });

    test('CI-3: labels and text', () => {
        assert.equal(controlLabel({ kind: 'run-pause', run: 'r2' }), 'CONTROL · PAUSE RUN r2');
        assert.equal(controlLabel({ kind: 'run-pause', run: 'r2', quest: 'q2' }), 'CONTROL · PAUSE RUN r2 (q2)');
        assert.equal(controlLabel({ kind: 'run-interrupt', run: ALL_RUNS, hard: true }), 'CONTROL · INTERRUPT ALL RUNS (HARD)');
        assert.equal(controlLabel({ kind: 'run-start', run: 'r1' }), 'CONTROL · START RUN r1');
        assert.equal(controlLabel({ kind: 'run-resume', run: 'r1' }), 'CONTROL · RESUME RUN r1');
        assert.equal(controlLabel({ kind: 'silence' }), 'CONTROL · SILENCE');
        assert.equal(controlLabel({ kind: 'unsilence' }), 'CONTROL · LIFT SILENCE');
        assert.equal(controlLabel({ kind: 'notify', text: 'x', channel: 'telegram' }), 'CONTROL · NOTIFY (telegram)');
        assert.equal(controlLabel({ kind: 'process-move', move: MOVE }), 'CONTROL · PROCESS MOVE');
        assert.equal(controlText({ kind: 'run-pause', run: ALL_RUNS }), '⏸ pause every run of every open window but this one');
        assert.match(controlText({ kind: 'notify', text: 'done' }), /^✉ notify: done$/);
        assert.deepEqual(controlOf({ processMove: MOVE }), { kind: 'process-move', move: MOVE });
        assert.equal(isControlItem({ processMove: MOVE }), true);
        assert.equal(isControlItem({ control: { kind: 'silence' } }), true);
        assert.equal(isControlItem({}), false);
    });

    test('CI-4: when each kind may run', () => {
        const item = (id: string, status: string, run = 'r1', extra: Partial<ControlQueueItem> = {}): ControlQueueItem => ({ id, status, run, ...extra });
        const pause = item('c', 'pending', 'r1', { control: { kind: 'run-pause', run: 'r2' } });
        assert.deepEqual(controlVerdict([item('a', 'sent'), item('b', 'sent'), pause], pause), { verdict: 'run' });
        assert.deepEqual(controlVerdict([item('a', 'sent'), item('b', 'staged'), pause], pause), { verdict: 'wait', on: 'item b before it in run r1 is staged' });
        assert.deepEqual(controlVerdict([item('a', 'error'), item('b', 'pending'), pause], pause), { verdict: 'held', on: 'item a before it in run r1 failed' });
        assert.deepEqual(controlVerdict([item('x', 'pending', 'r2'), item('y', 'chat'), pause], pause), { verdict: 'run' }, 'other runs and chat sends do not count');
        assert.deepEqual(controlVerdict([pause, item('later', 'pending')], pause), { verdict: 'run' }, 'items after it do not count');
        // The process move: its Proceed run's items.
        const pr = { quest: 'q1', state: {} as never, proceedId: 'p1' };
        const marker = item('m', 'pending', 'r1', { processMove: MOVE, processRun: pr });
        assert.deepEqual(controlVerdict([item('o', 'pending'), item('s', 'sent', 'r1', { processRun: pr }), marker], marker), { verdict: 'run' }, 'an item of another Proceed run does not count');
        assert.equal(controlVerdict([item('s', 'pending', 'r1', { processRun: pr }), marker], marker).verdict, 'wait');
        assert.equal(controlVerdict([item('s', 'error', 'r1', { processRun: pr }), marker], marker).verdict, 'held');
    });

    test('CI-5: notify placeholders', () => {
        const ctx = { quest: 'q1', run: 'r1', itemTitle: 'Reconcile', itemOutcome: 'done', todoId: 't1', todoTitle: 'Do it', todoStatus: 'completed' };
        assert.equal(renderNotifyText('${quest}/${run}: ${itemTitle} ${itemOutcome} — ${todoId} "${todoTitle}" ${todoStatus} ${other}', ctx),
            'q1/r1: Reconcile done — t1 "Do it" completed ${other}');
        assert.equal(renderNotifyText('${todoId}|${todoTitle}', { ...ctx, todoId: undefined, todoTitle: undefined }), '|', 'no todo: empty');
        const items: ControlQueueItem[] = [{ id: 'a', status: 'sent', run: 'r1' }, { id: 'b', status: 'pending', run: 'r2' }, { id: 'c', status: 'chat-sent', run: 'r1' }, { id: 'n', status: 'pending', run: 'r1' }];
        assert.equal(itemBefore(items, items[3])?.id, 'a');
        assert.equal(itemBefore(items, items[0]), undefined);
    });

    test('CI-6: RUNS', () => {
        const runs = [{ run: 'default' }, { run: 'r1' }, { run: 'r2' }];
        const items: RunActivityItem[] = [
            { id: 'a', status: 'sending', run: 'r1', awaitingAnswer: true },
            { id: 'b', status: 'sending', run: 'r2', awaitingAnswer: true, softInterrupt: { requestedAt: 1, heldAt: 2 } },
            { id: 'c', status: 'pending', run: 'default', control: { kind: 'notify' } },
        ];
        const entries = runActivityEntries(runs, items, [], ['default'], { notes: { default: 'paused by q1/r9' } });
        assert.equal(entries[0].state, 'paused');
        assert.equal(entries[0].pending, 0, 'a control item is no pending work');
        assert.equal(entries[0].detail, '0 pending — paused by q1/r9');
        assert.equal(entries[1].busy, true, 'an answer in flight');
        assert.equal('busy' in entries[2], false, 'held at its hold point');
        const silenced = runActivityEntries(runs, [], [], ['default', 'r1', 'r2'], { silenced: 'Silenced by q1/rec since 10:00', notes: { r1: 'silenced by q1/rec' } });
        assert.deepEqual(silenced.map((e) => [e.state, e.detail]), [
            ['paused', '0 pending — silenced — Silenced by q1/rec since 10:00'],
            ['paused', '0 pending — silenced — Silenced by q1/rec since 10:00'],
            ['paused', '0 pending — silenced — Silenced by q1/rec since 10:00'],
        ]);
        for (const waiting of [{ waitingFor: { reason: 'x', until: 'y' } }, { backgroundWait: { items: [{ id: 'cmd' }] } }, { awaitingAnswer: false }]) {
            const e = runActivityEntries([{ run: 'r1' }], [{ id: 'a', status: 'sending', run: 'r1', awaitingAnswer: true, ...waiting }], [], []);
            assert.equal('busy' in e[0], false, JSON.stringify(waiting));
        }
        assert.deepEqual(notYetHeld([{ window: '', run: 'a', busy: true }, { window: 'w', run: 'b', busy: false }]), [{ window: '', run: 'a', busy: true }]);
    });

    test('CI-7: the silence file', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'silence-'));
        try {
            configureWorkspaceSilence(dir);
            assert.equal(readWorkspaceSilence(), undefined);
            const silence = { quest: 'q1', run: 'rec', windowId: 'w1', itemId: 'i1', since: '2026-12-02T10:05:00.000Z', hard: true };
            assert.equal(writeWorkspaceSilence(silence), true);
            assert.deepEqual(readWorkspaceSilence(), silence);
            writeSilenceRestore('q1', { runs: ['r1', 'r1', 'r2'], staged: ['x'] });
            assert.deepEqual(readSilenceRestore('q1'), { runs: ['r1', 'r2'], staged: ['x'] });
            assert.deepEqual(readSilenceRestore('q2'), { runs: [], staged: [] });
            writeSilenceRestore('q1', { runs: [], staged: [] });
            assert.equal(fs.existsSync(path.join(dir, 'silence-restore', 'q1.json')), false, 'an empty record is removed');
            assert.equal(writeWorkspaceSilence(undefined), true);
            assert.equal(readWorkspaceSilence(), undefined);
            const at = new Date(2026, 11, 2, 10, 5);
            assert.equal(silenceBanner({ ...silence, since: at.toISOString() }, new Date(2026, 11, 2, 11, 0)), 'Silenced by q1/rec since 10:05');
            assert.match(silenceBanner({ ...silence, since: at.toISOString() }, new Date(2026, 11, 3, 9, 0)), /^Silenced by q1\/rec since 2026-12-0\d 10:05$/);
        } finally {
            configureWorkspaceSilence(undefined);
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('CI-8: window requests', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'control-requests-'));
        try {
            configureWindowRequests(dir, 'w2');
            const calls: string[] = [];
            const handlers = {
                answerAsk: () => false,
                resumeRun: () => false,
                controlRun: (action: string, run: string, opts: { hard: boolean; by: string }) => { calls.push(`${action} ${run} ${opts.hard} ${opts.by}`); return true; },
                silence: (s: { quest: string }) => { calls.push(`silence ${s.quest}`); return true; },
                unsilence: () => { calls.push('unsilence'); return true; },
            };
            assert.ok(sendWindowRequest('w2', { type: 'controlRun', action: 'interrupt', run: '*', hard: true, by: 'q1/rec' }));
            assert.ok(sendWindowRequest('w2', { type: 'silence', silence: { quest: 'q1', run: 'rec', windowId: 'w1', itemId: 'i', since: 'now' } }));
            assert.ok(sendWindowRequest('w2', { type: 'unsilence' }));
            assert.ok(sendWindowRequest('w2', { type: 'controlRun', action: 'reboot' as never, run: 'r1', by: 'x' }));
            assert.equal(takeWindowRequests(handlers as never), 3, 'the unknown action is not carried out');
            assert.deepEqual(calls, ['interrupt * true q1/rec', 'silence q1', 'unsilence']);
        } finally {
            configureWindowRequests(undefined, undefined);
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('CI-9: the further kinds and their fields', () => {
        assert.deepEqual(ok({ kind: 'wait-todo', todo: 'q2/t1' }), { kind: 'wait-todo', todo: 'q2/t1' });
        assert.deepEqual(ok({ kind: 'wait-run', run: 'r2', quest: 'q2' }), { kind: 'wait-run', run: 'r2', quest: 'q2' });
        assert.deepEqual(ok({ kind: 'wait-run', item: 'abc' }), { kind: 'wait-run', item: 'abc' });
        assert.deepEqual(ok({ kind: 'barrier', name: 'phase2', count: 3 }), { kind: 'barrier', name: 'phase2', count: 3 });
        assert.deepEqual(ok({ kind: 'wait-time', at: '03:00' }), { kind: 'wait-time', at: '03:00' });
        assert.deepEqual(ok({ kind: 'wait-time', minutes: 30 }), { kind: 'wait-time', minutes: 30 });
        assert.deepEqual(ok({ kind: 'wait-user' }), { kind: 'wait-user' });
        assert.deepEqual(ok({ kind: 'wait-user', text: 'look', channel: 'telegram' }), { kind: 'wait-user', text: 'look', channel: 'telegram' });
        assert.deepEqual(ok({ kind: 'set-variable', name: 'custom.phase', value: '' }), { kind: 'set-variable', name: 'phase', value: '' });
        assert.deepEqual(ok({ kind: 'set-aspect', aspect: 'language', choice: '', quest: '*' }), { kind: 'set-aspect', aspect: 'language', choice: '', quest: '*' });
        assert.deepEqual(ok({ kind: 'night-mode', on: false }), { kind: 'night-mode', on: false });
        assert.deepEqual(ok({ kind: 'proceed', run: 'chg1', quest: 'q2' }), { kind: 'proceed', run: 'chg1', quest: 'q2' });
        assert.deepEqual(ok({ kind: 'quest-refresh' }), { kind: 'quest-refresh' });
        assert.deepEqual(ok({ kind: 'send-to-quest', quest: 'q2', send: { text: 'hi', run: 'r1' } }), { kind: 'send-to-quest', quest: 'q2', send: { text: 'hi', run: 'r1' } });
        for (const [raw, why] of [
            [{ kind: 'wait-todo' }, /names its `todo`/],
            [{ kind: 'wait-todo', todo: 'a/b/c' }, /is no todo/],
            [{ kind: 'wait-run' }, /names the `run`/],
            [{ kind: 'wait-run', item: 'x', quest: 'q2' }, /takes no `quest`/],
            [{ kind: 'barrier' }, /names the rendezvous/],
            [{ kind: 'barrier', name: 'b', count: 1 }, /at least 2/],
            [{ kind: 'wait-time' }, /either `at`/],
            [{ kind: 'wait-time', at: '03:00', minutes: 5 }, /either `at`/],
            [{ kind: 'wait-time', at: '25:00' }, /is no time/],
            [{ kind: 'wait-time', minutes: 99999 }, /at most/],
            [{ kind: 'set-variable', name: 'v' }, /`value` as a string/],
            [{ kind: 'set-aspect', aspect: 'language' }, /gives the `choice`/],
            [{ kind: 'night-mode' }, /`on: true` or `on: false`/],
            [{ kind: 'proceed' }, /names the `run`/],
            [{ kind: 'proceed', run: 'r1', quest: '*' }, /goes with `set-aspect` and `night-mode` only/],
            [{ kind: 'send-to-quest', send: { text: 'x' } }, /names the `quest`/],
            [{ kind: 'send-to-quest', quest: 'q2' }, /as `send`/],
            [{ kind: 'send-to-quest', quest: 'q2', send: { quest: 'q3', text: 'x' } }, /takes no `quest`/],
            [{ kind: 'send-to-quest', quest: 'q2', send: {} }, /needs its `text`/],
            [{ kind: 'quest-refresh', run: 'r1' }, /`run` makes no sense/],
        ] as Array<[Record<string, unknown>, RegExp]>) {
            assert.match(refused(raw), why, JSON.stringify(raw));
        }
    });

    test('CI-10: labels and texts of the further kinds', () => {
        const label = (raw: Record<string, unknown>): string => controlLabel(ok(raw));
        assert.equal(label({ kind: 'wait-todo', todo: 'q2/t1' }), 'CONTROL · WAIT FOR TODO q2/t1');
        assert.equal(label({ kind: 'wait-run', run: 'r2', quest: 'q2' }), 'CONTROL · WAIT FOR RUN r2 (q2)');
        assert.equal(label({ kind: 'wait-run', item: 'abc' }), 'CONTROL · WAIT FOR ITEM abc');
        assert.equal(label({ kind: 'barrier', name: 'phase2', count: 3 }), 'CONTROL · BARRIER phase2 (3)');
        assert.equal(label({ kind: 'wait-time', at: '03:00' }), 'CONTROL · WAIT UNTIL 03:00');
        assert.equal(label({ kind: 'wait-time', minutes: 30 }), 'CONTROL · WAIT 30 MIN');
        assert.equal(label({ kind: 'wait-user', channel: 'telegram' }), 'CONTROL · CHECKPOINT (telegram)');
        assert.equal(label({ kind: 'set-variable', name: 'v', value: 'x', run: 'r2' }), 'CONTROL · SET v IN RUN r2');
        assert.equal(label({ kind: 'set-aspect', aspect: 'language', choice: 'de', quest: '*' }), 'CONTROL · SET ASPECT language = de (ALL WINDOWS)');
        assert.equal(label({ kind: 'night-mode', on: true }), 'CONTROL · NIGHT MODE ON');
        assert.equal(label({ kind: 'proceed', run: 'chg1' }), 'CONTROL · PROCEED RUN chg1');
        assert.equal(label({ kind: 'quest-refresh' }), 'CONTROL · QUEST REFRESH');
        assert.equal(label({ kind: 'send-to-quest', quest: 'q2', send: { text: 'hi' } }), 'CONTROL · SEND TO q2');
        assert.equal(controlText(ok({ kind: 'wait-todo', todo: 't1' })), '⏳ wait until todo t1 is completed or cancelled');
        assert.equal(controlText(ok({ kind: 'send-to-quest', quest: 'q2', send: { text: 'hi\nthere' } })), '➜ send to q2: hi');
        assert.equal(controlText(ok({ kind: 'night-mode', on: false, quest: '*' })), '🌙 night mode off in every open window');
        assert.deepEqual(['wait-todo', 'wait-run', 'barrier', 'wait-time', 'wait-user', 'notify', 'proceed'].map((k) => isWaitingControlKind(k as never)), [true, true, true, true, true, false, false]);
    });

    test('CI-11: when a wait-time ends', () => {
        const now = new Date(2026, 11, 2, 10, 30, 0).getTime();
        assert.equal(waitTimeUntil({ kind: 'wait-time', minutes: 15 }, now), now + 15 * 60_000);
        assert.equal(waitTimeUntil({ kind: 'wait-time', at: '11:00' }, now), new Date(2026, 11, 2, 11, 0, 0).getTime(), 'later today');
        assert.equal(waitTimeUntil({ kind: 'wait-time', at: '03:00' }, now), new Date(2026, 11, 3, 3, 0, 0).getTime(), 'passed today: tomorrow');
        assert.equal(waitTimeUntil({ kind: 'wait-time', at: '2026-12-05T08:00' }, now), Date.parse('2026-12-05T08:00'));
        assert.equal(waitTimeText(new Date(2026, 11, 2, 11, 0, 0).getTime(), now), 'WAITING UNTIL 11:00 (in 30 min)');
        assert.equal(waitTimeText(new Date(2026, 11, 3, 3, 0, 0).getTime(), now), 'WAITING UNTIL 2026-12-03 03:00 (in 16 h 30 min)');
        assert.deepEqual(todoRef('q2/t1', 'q1'), { quest: 'q2', id: 't1' });
        assert.deepEqual(todoRef('t1', 'q1'), { quest: 'q1', id: 't1' });
    });

    test('CI-12: the barrier rule', () => {
        const at = (s: number): string => new Date(Date.UTC(2026, 11, 2, 10, 0, s)).toISOString();
        const me: BarrierParticipant = { windowId: 'w1', quest: 'q1', run: 'r1', itemId: 'a', reached: true, reachedAt: at(10) };
        const lane = (over: Partial<BarrierParticipant>): BarrierParticipant => ({ windowId: 'w2', quest: 'q2', run: 'r9', itemId: 'x', reached: false, ...over });
        const alive = new Set(['w1', 'w2']);
        assert.deepEqual(barrierVerdict([me], me, undefined, alive), { release: true, reached: 1, total: 1 }, 'alone: goes on');
        assert.deepEqual(barrierVerdict([me, lane({})], me, undefined, alive), { release: false, reached: 1, total: 2 }, 'a lane still to come');
        assert.deepEqual(barrierVerdict([me, lane({ reached: true })], me, undefined, alive), { release: true, reached: 2, total: 2 });
        assert.deepEqual(barrierVerdict([me, lane({ reached: true, releasedAt: at(20) })], me, undefined, alive), { release: true, reached: 2, total: 2 }, 'went on after me: same rendezvous');
        assert.deepEqual(barrierVerdict([me, lane({ reached: true, releasedAt: at(5) })], me, undefined, alive), { release: true, reached: 1, total: 1 }, 'an older rendezvous is left out');
        assert.deepEqual(barrierVerdict([me, lane({ windowId: 'gone' })], me, undefined, alive), { release: true, reached: 1, total: 1 }, 'a gone window is left out');
        assert.deepEqual(barrierVerdict([me, lane({ reached: true })], me, 3, alive), { release: false, reached: 2, total: 3 }, 'count: a third lane');
        assert.equal(barrierText('phase2', { release: false, reached: 2, total: 3 }), 'BARRIER phase2 2/3');
    });

    test('CI-13: a checkpoint in USER NOTIFICATIONS', () => {
        const event = (id: string, kind: string, at: string): NotificationEvent => ({
            id, type: 'queueHolding', at, windowId: 'w1', quest: 'q1', run: 'r1', who: { kind: 'extension', label: 'the queue' },
            user: { kind, title: kind === 'checkpoint' ? 'Checkpoint in run r1: look' : 'Checkpoint passed in run r1', details: [], queueItemId: 'item1' },
        } as NotificationEvent);
        const open = userNotificationRows([event('e1', 'checkpoint', '2026-12-02T10:00:00.000Z')]);
        assert.equal(open.length, 1);
        assert.equal(open[0].state, 'open');
        assert.deepEqual(open[0].continueCheckpoint, { windowId: 'w1', itemId: 'item1' });
        const passed = userNotificationRows([event('e1', 'checkpoint', '2026-12-02T10:00:00.000Z'), event('e2', 'checkpoint-passed', '2026-12-02T10:05:00.000Z')]);
        assert.equal(passed.length, 1, 'the passed event is no row');
        assert.deepEqual([passed[0].state, passed[0].outcome, passed[0].continueCheckpoint], ['answered', 'continued', undefined]);
    });

    test('CI-14: window requests of the further kinds', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'control-requests-'));
        try {
            configureWindowRequests(dir, 'w2');
            const calls: string[] = [];
            const handlers = {
                answerAsk: () => false,
                resumeRun: () => false,
                setChatVariable: (run: string, name: string, value: string, by: string) => { calls.push(`var ${run} ${name}=${value} ${by}`); return true; },
                proceedRun: (run: string, by: string) => { calls.push(`proceed ${run} ${by}`); return true; },
                continueCheckpoint: (id: string) => { calls.push(`continue ${id}`); return true; },
            };
            assert.ok(sendWindowRequest('w2', { type: 'setChatVariable', run: 'main', name: 'phase', value: 'two', by: 'q1/r1' }));
            assert.ok(sendWindowRequest('w2', { type: 'proceedRun', run: 'chg1', by: 'q1/r1' }));
            assert.ok(sendWindowRequest('w2', { type: 'continueCheckpoint', itemId: 'item1' }));
            assert.equal(takeWindowRequests(handlers as never), 3);
            assert.deepEqual(calls.sort(), ['continue item1', 'proceed chg1 q1/r1', 'var main phase=two q1/r1']);
        } finally {
            configureWindowRequests(undefined, undefined);
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
