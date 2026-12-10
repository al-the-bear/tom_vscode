/**
 * The lease table (collab_execution 06_cex4, utils/leaseTable.ts). Pure.
 *
 *   LTAB-1 the overlap rule: paths by whole segments, the whole repository, branches, release assets, named
 *          resources, different types
 *   LTAB-2 the table read back: the format, a lease without its fields, a resource the notation refuses
 *   LTAB-3 claims: a conflict names the holder; the same holder (an item, a group re-entering) never conflicts; the
 *          holder's entry takes the union
 *   LTAB-4 release (all, or some resources), renew (the lost holders), free by id
 *   LTAB-5 staleness with a fake clock: stale after 30 minutes, and a stale lease still holds
 *   LTAB-6 the tables and their fixed order; named resources in the chosen repository; the retry delays
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    LEASE_STALE_MS, claimInTable, emptyLeaseTable, formatLeaseTable, freeInTable, groupByLeaseRepository, isStale, leaseConflicts,
    leaseRepositoryOf, leaseRetryDelayMs, newLeaseId, parseLeaseTable, releaseInTable, renewInTable, resourcesOverlap, sameHolder,
    type LeaseHolder, type LeaseTable,
} from '../leaseTable';

const R = 'git://github.com/al-the-bear/tom_vscode';
const T0 = new Date('2026-12-10T12:00:00Z');
const at = (min: number): Date => new Date(T0.getTime() + min * 60_000);
const holder = (item: string, extra: Partial<LeaseHolder> = {}): LeaseHolder => ({ machine: 'mbp', window: 'w1', quest: 'q1', run: 'r1', item, ...extra });

function claimed(table: LeaseTable, h: LeaseHolder, resources: string[], now = T0, id = 'l-1'): LeaseTable {
    const r = claimInTable(table, h, resources, 'work', now, id);
    assert.ok(r.ok, JSON.stringify(r));
    return r.table;
}

describe('the lease table', () => {
    test('LTAB-1: the overlap rule', () => {
        const yes: Array<[string, string]> = [
            [`${R}#a/`, `${R}#a/c/x.dart`], [`${R}#a/x.dart`, `${R}#a/x.dart`], [R, `${R}#a/b/`], [`${R}@release/1.2.0#a/`, `${R}@release/1.2.0#a/b/x`],
            [R, `${R}@release/1.2.0#a/`], ['git-release://github.com/al-the-bear/tom_vscode/releases/vsix', 'git-release://github.com/al-the-bear/tom_vscode/releases/vsix/a.vsix'],
            ['named://pub.dev', 'named://pub.dev/tom_core'], ['named://release/app@1.x', 'named://release/app@1.x'],
        ];
        const no: Array<[string, string]> = [
            [`${R}#a/b/`, `${R}#a/c/`], [`${R}#a/x`, `${R}#a/xy`], [`${R}#a/`, 'git://github.com/al-the-bear/other#a/'],
            [`${R}@release/1.2.0#a/`, `${R}@release/1.3.0#a/`], [`${R}@release/1.2.0#a/`, `${R}#a/`],
            ['named://release/app@1.x', 'named://release/app@2.x'], [R, 'git-release://github.com/al-the-bear/tom_vscode/releases/vsix'], [R, 'named://pub.dev/tom_core'],
        ];
        for (const [a, b] of yes) { assert.equal(resourcesOverlap(a, b), true, `${a} / ${b}`); assert.equal(resourcesOverlap(b, a), true); }
        for (const [a, b] of no) { assert.equal(resourcesOverlap(a, b), false, `${a} / ${b}`); }
    });

    test('LTAB-2: the table read back', () => {
        const table = claimed(emptyLeaseTable(), holder('i1'), [`${R}#a/`, 'git://GitHub.com/al-the-bear/tom_vscode.git#b/']);
        assert.deepEqual(table.leases[0].resources, [`${R}#a/`, `${R}#b/`], 'normal form');
        const back = parseLeaseTable(formatLeaseTable(table));
        assert.deepEqual(back, { ok: true, table: { format: 1, leases: [{ ...table.leases[0], holder: { ...table.leases[0].holder, todo: null, group: null, feature: null } }] } });
        const refused = (text: string, reason: RegExp): void => {
            const r = parseLeaseTable(text);
            assert.equal(r.ok, false);
            assert.match(!r.ok ? r.reason : '', reason);
        };
        refused('{', /not JSON/);
        refused('{"format":2,"leases":[]}', /unknown format 2/);
        refused('{"format":1}', /no `leases` list/);
        refused('{"format":1,"leases":[{"id":"x"}]}', /lease 1 lacks its fields/);
        const bad = JSON.parse(formatLeaseTable(table));
        bad.leases[0].resources = ['owner/repo/**/*.dart'];
        refused(JSON.stringify(bad), /is no resource/);
    });

    test('LTAB-3: claims', () => {
        const t = claimed(emptyLeaseTable(), holder('i1'), [`${R}#a/`]);
        const other = claimInTable(t, holder('i2'), [`${R}#a/b/x.dart`, `${R}#c/`], 'work', T0, 'l-2');
        assert.equal(other.ok, false);
        assert.deepEqual(!other.ok && other.conflicts.map((c) => [c.resource, c.held, c.lease.holder.item, c.stale]), [[`${R}#a/b/x.dart`, `${R}#a/`, 'i1', false]]);
        const more = claimed(t, holder('i1'), [`${R}#a/b/`, `${R}#c/`]);
        assert.equal(more.leases.length, 1, 'the same holder: one entry');
        assert.deepEqual(more.leases[0].resources, [`${R}#a/`, `${R}#a/b/`, `${R}#c/`]);
        // A group re-enters its own lease: a member todo's item claims inside it.
        const group = claimed(emptyLeaseTable(), holder('i1', { group: 'g1' }), [`${R}#a/`]);
        assert.equal(sameHolder(holder('i9', { group: 'g1', todo: 't2' }), holder('i1', { group: 'g1' })), true);
        assert.equal(claimInTable(group, holder('i9', { group: 'g1', todo: 't2' }), [`${R}#a/x`], 'work', T0, 'l-3').ok, true);
        assert.equal(claimInTable(group, holder('i9', { group: 'g2' }), [`${R}#a/x`], 'work', T0, 'l-4').ok, false);
        assert.equal(sameHolder(holder('i1'), holder('i1', { window: 'w2' })), false, 'another window is another holder');
        assert.match(newLeaseId(T0, 'mbp', () => 0.5), /^l-2026-12-10T12:00:00Z-mbp-[a-z0-9]{4}$/);
    });

    test('LTAB-4: release, renew, free', () => {
        let t = claimed(emptyLeaseTable(), holder('i1'), [`${R}#a/`, `${R}#b/`]);
        t = claimed(t, holder('i2'), [`${R}#c/`], T0, 'l-2');
        const some = releaseInTable(t, holder('i1'), [`${R}#a/`]);
        assert.deepEqual([some.released, some.table.leases.map((l) => l.resources)], [[`${R}#a/`], [[`${R}#b/`], [`${R}#c/`]]]);
        const all = releaseInTable(some.table, holder('i1'));
        assert.deepEqual(all.table.leases.map((l) => l.holder.item), ['i2'], 'an emptied entry goes');
        const renewed = renewInTable(t, [holder('i1'), holder('i3')], at(15));
        assert.equal(renewed.renewed, 1);
        assert.deepEqual(renewed.lost, [holder('i3')]);
        assert.equal(renewed.table.leases.find((l) => l.holder.item === 'i1')?.renewedAt, at(15).toISOString());
        assert.equal(renewed.table.leases.find((l) => l.holder.item === 'i2')?.renewedAt, T0.toISOString(), 'others untouched');
        const freed = freeInTable(t, 'l-2');
        assert.deepEqual([freed.freed?.holder.item, freed.table.leases.length], ['i2', 1]);
        assert.equal(freeInTable(t, 'l-none').freed, undefined);
    });

    test('LTAB-5: staleness', () => {
        const t = claimed(emptyLeaseTable(), holder('i1'), [`${R}#a/`]);
        assert.equal(isStale(t.leases[0], at(29)), false);
        assert.equal(isStale(t.leases[0], at(31)), true);
        assert.equal(LEASE_STALE_MS, 30 * 60_000);
        const late = leaseConflicts(t, holder('i2'), [`${R}#a/x`], at(45));
        assert.deepEqual(late.map((c) => c.stale), [true], 'a stale lease still holds: only the user frees it');
        const renewed = renewInTable(t, [holder('i1')], at(20)).table;
        assert.equal(isStale(renewed.leases[0], at(45)), false);
    });

    test('LTAB-6: tables and their order', () => {
        const named = 'git://github.com/al-the-bear/al_the_bear';
        const { groups, unplaced } = groupByLeaseRepository([`${R}#a/`, 'git://github.com/al-the-bear/alpha#x', 'named://release/app@1.x', `${R}#b/`], named);
        assert.deepEqual(groups.map((g) => [g.repository, g.resources.length]), [[named, 1], ['git://github.com/al-the-bear/alpha', 1], [R, 2]], 'sorted by key');
        assert.deepEqual(unplaced, []);
        assert.deepEqual(groupByLeaseRepository(['named://pub.dev/tom_core'], undefined).unplaced, ['named://pub.dev/tom_core']);
        assert.equal(leaseRepositoryOf('git-release://github.com/al-the-bear/tom_vscode/releases/v1', named), R);
        assert.equal(leaseRepositoryOf('git://example.org:8443/me/x#a', named), 'git://example.org:8443/me/x');
        assert.deepEqual([0, 1, 2, 5].map((n) => leaseRetryDelayMs(n, () => 0)), [30_000, 60_000, 120_000, 120_000]);
        assert.equal(leaseRetryDelayMs(0, () => 0.999), 34_995);
    });
});
