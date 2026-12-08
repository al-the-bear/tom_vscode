/**
 * Timer groups, the gate and the slot rule (utils/timerGroups.ts) and the store edits (utils/timedStore.ts);
 * collab_execution 02_cex3.
 *
 *   TGR-1 the gate: the entry's switch, its group's switch, a system group with the global switch off and out of the
 *         global slots, another group and no group needing the global switch
 *   TGR-2 the interval slot: never fired is due; not yet due; due within the grace; the latest slot missed; the
 *         weekday filter; the last skipped slot counts
 *   TGR-3 the release group name, the owner, the groups as stored
 *   TGR-4 the store: a new entry's run, a patch clearing the target, a completed entry locked, removing a group
 *         with its entries
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    intervalSlot, normalizeTimerGroups, parseReleaseTimerGroupName, parseTimerOwner, releaseTimerGroupName, sameMinute, timedEntryGate,
    type TimerGroup,
} from '../timerGroups.js';
import { applyTimedPatch, createTimedEntry, normalizeTimedStore, putTimerGroup, removeTimerGroup } from '../timedStore.js';

const on = { enabled: true, status: 'active' };
const groups: TimerGroup[] = [
    { name: 'quest-keeper', system: true, enabled: true },
    { name: 'mine', system: false, enabled: true },
    { name: 'stopped', system: true, enabled: false },
];

describe('timer groups', () => {
    test('TGR-1: the gate', () => {
        const ctx = { timerActivated: false, inGlobalSlot: false, groups };
        assert.deepEqual(timedEntryGate({ ...on, group: 'quest-keeper' }, ctx), { fires: true }, 'a system group: global switch off, out of slot');
        assert.deepEqual(timedEntryGate({ ...on, group: 'stopped' }, ctx), { fires: false, reason: 'group off' });
        assert.deepEqual(timedEntryGate({ ...on, group: 'mine' }, ctx), { fires: false, reason: 'timer off' });
        assert.deepEqual(timedEntryGate(on, ctx), { fires: false, reason: 'timer off' });
        assert.deepEqual(timedEntryGate(on, { ...ctx, timerActivated: true }), { fires: false, reason: 'out of slot' });
        assert.deepEqual(timedEntryGate({ ...on, group: 'mine' }, { ...ctx, timerActivated: true, inGlobalSlot: true }), { fires: true });
        assert.deepEqual(timedEntryGate({ enabled: false, status: 'paused', group: 'quest-keeper' }, ctx), { fires: false, reason: 'disabled' });
        assert.deepEqual(timedEntryGate({ ...on, group: 'unknown' }, { ...ctx, timerActivated: true, inGlobalSlot: true }), { fires: true }, 'a group not stored: as no group');
    });

    test('TGR-2: the interval slot', () => {
        const now = new Date('2026-12-08T12:00:00');
        const ago = (min: number): string => new Date(now.getTime() - min * 60_000).toISOString();
        const grace = 120_000;
        assert.deepEqual(intervalSlot({ intervalMinutes: 30 }, now, grace), { kind: 'due', slotAt: now }, 'never fired');
        assert.deepEqual(intervalSlot({ intervalMinutes: 30, lastSentAt: ago(10) }, now, grace), { kind: 'none' });
        const due = intervalSlot({ intervalMinutes: 30, lastSentAt: ago(31) }, now, grace);
        assert.equal(due.kind, 'due');
        assert.equal((due as { slotAt: Date }).slotAt.toISOString(), ago(1), 'the slot is the schedule\'s, not the tick\'s');
        const missed = intervalSlot({ intervalMinutes: 30, lastSentAt: ago(95) }, now, grace);
        assert.equal(missed.kind, 'missed', 'the latest slot passed 5 minutes ago: the window was closed');
        assert.equal((missed as { slotAt: Date }).slotAt.toISOString(), ago(5));
        assert.equal(intervalSlot({ intervalMinutes: 30, lastSentAt: ago(91) }, now, grace).kind, 'due', 'earlier slots missed, the latest one now: fired once');
        assert.deepEqual(intervalSlot({ intervalMinutes: 30, lastSentAt: ago(60), lastSlotAt: ago(5) }, now, grace), { kind: 'none' }, 'the last skipped slot counts');
        const otherDay = (now.getDay() + 1) % 7;
        assert.deepEqual(intervalSlot({ intervalMinutes: 30, intervalWeekdays: [otherDay] }, now, grace), { kind: 'none' });
        assert.equal(sameMinute(new Date('2026-12-08T12:00:05'), new Date('2026-12-08T12:00:55')), true);
        assert.equal(sameMinute(new Date('2026-12-08T12:00:05'), new Date('2026-12-08T12:01:00')), false);
    });

    test('TGR-3: names and owners', () => {
        assert.equal(releaseTimerGroupName('tom_uam', '1.1.0'), 'release/tom_uam@1.1.0');
        assert.deepEqual(parseReleaseTimerGroupName('release/tom_uam@1.1.0'), { product: 'tom_uam', version: '1.1.0' });
        assert.equal(parseReleaseTimerGroupName('quest-keeper'), undefined);
        assert.deepEqual(parseTimerOwner({ kind: 'release', id: 'tom_uam@1.1.0', extra: 1 }), { kind: 'release', id: 'tom_uam@1.1.0' });
        assert.equal(parseTimerOwner({ kind: 'feature' }), undefined, 'not an owner kind');
        assert.deepEqual(normalizeTimerGroups([{ name: 'a', system: true }, { name: 'a' }, { name: '' }, 'x', { name: 'b', enabled: false, owner: { kind: 'todo', id: 't1' } }]), [
            { name: 'a', system: true, enabled: true },
            { name: 'b', system: false, enabled: false, owner: { kind: 'todo', id: 't1' } },
        ]);
    });

    test('TGR-4: the store edits', () => {
        const store = normalizeTimedStore({ entries: [{ originalText: 'old', scheduleMode: 'interval' }] }, () => 'id-1');
        assert.equal(store.timerActivated, true);
        assert.equal(store.entries[0].run, 'default', 'an entry of an earlier build fires into default');
        assert.equal(store.entries[0].id, 'id-1');
        const e = createTimedEntry({ enabled: true, template: '(None)', originalText: 'x', scheduleMode: 'interval', run: ' r1 ', session: 's1', group: 'g' }, 'e1');
        assert.deepEqual([e.run, e.status], ['r1', 'active']);
        assert.deepEqual(applyTimedPatch(e, { session: '', run: '', enabled: false }), { applied: true, paused: true });
        assert.deepEqual([e.run, 'session' in e, e.status], ['default', false, 'paused']);
        e.status = 'completed';
        assert.deepEqual(applyTimedPatch(e, { run: 'r2' }), { applied: false, paused: false });
        assert.equal(e.run, 'default');
        const data = { entries: [e, createTimedEntry({ enabled: true, template: '(None)', originalText: 'y', scheduleMode: 'interval' }, 'e2')], groups: [] as TimerGroup[] };
        putTimerGroup(data.groups, 'g', { system: true });
        assert.deepEqual(removeTimerGroup(data, 'g'), { existed: true, removedEntries: ['e1'] });
        assert.deepEqual([data.entries.map((x) => x.id), data.groups], [['e2'], []]);
        assert.deepEqual(removeTimerGroup(data, 'g'), { existed: false, removedEntries: [] });
    });
});
