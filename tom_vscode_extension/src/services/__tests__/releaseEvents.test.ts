/**
 * The release-tagged event (release_cycles 08a_rcy6; services/releaseEvents.ts) on stub ports: product `app` with
 * 1.0.0 released, 2.0.0 in work on line 2.x on 1.0.0, 1.1.0 in work on line 1.x.
 *
 *   REV-1 up to the end of Phase 3: an event item offering the take-in, routed (a closed window's inbox answered)
 *   REV-2 past Phase 3: the owed replay recorded, the release master told; a failed record named
 *   REV-3 nothing raised: the same line, a base not older, a release not in work, a version already handled, an
 *         unknown version
 *   REV-4 two tags in a row raise two events; releasedByWrite, compareVersions
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { compareVersions, raiseReleaseTagged, releasedByWrite, type ProductRelease, type ReleaseEventPorts } from '../releaseEvents';

interface Recorded { notes: Array<{ quest: string; release: string; text: string; data: Record<string, unknown> }>; owed: Array<[string, string]> }

function ports(releases: ProductRelease[], phases: Record<string, string | undefined>, opts: { delivered?: string; oweFails?: string } = {}): ReleaseEventPorts & Recorded {
    const rec: Recorded = { notes: [], owed: [] };
    return {
        ...rec,
        releases: () => releases,
        phaseOf: (_quest, release) => phases[release],
        notify: async (quest, release, text, data) => { rec.notes.push({ quest, release, text, data }); return opts.delivered ?? 'queued'; },
        owe: async (items, onto) => { rec.owed.push([items, onto]); return opts.oweFails ? { ok: false, error: opts.oweFails } : { ok: true }; },
    };
}

/** The phases by release (a release id is no property name). */
const phaseMap = (release: string, phase: string): Record<string, string> => Object.fromEntries([[release, phase]]);

const rel = (version: string, status: string, extra: Partial<ProductRelease> = {}): ProductRelease => ({ release: `app@${version}`, version, status, quest: 'q', handled: [], ...extra });

const base = (): ProductRelease[] => [
    rel('1.0.0', 'released', { line: '1.x' }),
    rel('2.0.0', 'inWork', { line: '2.x', base: '1.0.0' }),
    rel('1.1.0', 'inWork', { line: '1.x', base: '1.0.0' }),
];

describe('REV release-tagged event', () => {
    test('REV-1: up to Phase 3 the take-in is offered, routed', async () => {
        const releases = base();
        releases[2].status = 'released';
        const p = ports(releases, phaseMap('app@2.0.0', 'phase3-2'), { delivered: 'inbox' });
        const out = await raiseReleaseTagged(p, 'app', '1.1.0');
        assert.deepEqual(out, [{ release: 'app@2.0.0', action: 'takeIn', delivered: 'inbox' }]);
        assert.equal(p.notes.length, 1);
        assert.deepEqual([p.notes[0].quest, p.notes[0].release, p.notes[0].data.offer, p.notes[0].data.tagged], ['q', 'app@2.0.0', 'takeIn', 'app@1.1.0']);
        assert.match(p.notes[0].text, /tom_specs_take_in/);
        assert.match(p.notes[0].text, /tomAi_takeIn \{release: "app@2.0.0", from: "app@1.1.0"\}/);
        assert.deepEqual(p.owed, []);
        // Not started yet: Phase 0, still offered.
        const p0 = ports(releases, {});
        assert.equal((await raiseReleaseTagged(p0, 'app', '1.1.0'))[0].action, 'takeIn');
        assert.match(p0.notes[0].text, /not started/);
    });

    test('REV-2: past Phase 3 the replay is owed', async () => {
        const releases = base();
        releases[2].status = 'released';
        const p = ports(releases, phaseMap('app@2.0.0', 'phase5'));
        assert.deepEqual(await raiseReleaseTagged(p, 'app', '1.1.0'), [{ release: 'app@2.0.0', action: 'owe', delivered: 'queued' }]);
        assert.deepEqual(p.owed, [['app@1.1.0', 'app@2.0.0']]);
        assert.equal(p.notes[0].data.offer, 'replayOwed');
        assert.match(p.notes[0].text, /owes a replay of app@1\.1\.0/);
        const failed = ports(releases, phaseMap('app@2.0.0', 'phaser'), { oweFails: 'dirty' });
        const out = await raiseReleaseTagged(failed, 'app', '1.1.0');
        assert.deepEqual([out[0].action, out[0].error, failed.notes[0].data.owed], ['owe', 'dirty', false]);
        assert.match(failed.notes[0].text, /tomAi_replay \{items: "app@1\.1\.0", onto: "app@2\.0\.0", owe: true\}/);
    });

    test('REV-3: nothing raised', async () => {
        // The same line: 1.1.0 tagged, 1.2.0 in work on 1.x.
        const sameLine = [rel('1.0.0', 'released'), rel('1.1.0', 'released', { base: '1.0.0' }), rel('1.2.0', 'inWork', { base: '1.0.0' })];
        assert.deepEqual(await raiseReleaseTagged(ports(sameLine, {}), 'app', '1.1.0'), []);
        // A base not older than the tagged version.
        const newer = [rel('1.1.0', 'released', { line: '1.x' }), rel('2.0.0', 'inWork', { line: '2.x', base: '1.1.0' })];
        assert.deepEqual(await raiseReleaseTagged(ports(newer, {}), 'app', '1.1.0'), []);
        // Not in work.
        const planned = [rel('1.1.0', 'released', { line: '1.x' }), rel('2.0.0', 'planned', { line: '2.x', base: '1.0.0' })];
        assert.deepEqual(await raiseReleaseTagged(ports(planned, {}), 'app', '1.1.0'), []);
        // Already taken in.
        const handled = [rel('1.1.0', 'released', { line: '1.x' }), rel('2.0.0', 'inWork', { line: '2.x', base: '1.0.0', handled: ['1.1.0'] })];
        const p = ports(handled, {});
        assert.deepEqual(await raiseReleaseTagged(p, 'app', '1.1.0'), []);
        assert.deepEqual([p.notes, p.owed], [[], []]);
        // An unknown version.
        assert.deepEqual(await raiseReleaseTagged(ports(base(), {}), 'app', '9.9.9'), []);
    });

    test('REV-4: two tags, two events; the helpers', async () => {
        const releases = [
            rel('1.0.0', 'released', { line: '1.x' }),
            rel('1.0.1', 'released', { line: '1.x', base: '1.0.0' }),
            rel('1.0.2', 'released', { line: '1.x', base: '1.0.1' }),
            rel('2.0.0', 'inWork', { line: '2.x', base: '1.0.0' }),
        ];
        const p = ports(releases, phaseMap('app@2.0.0', 'phase2'));
        await raiseReleaseTagged(p, 'app', '1.0.1');
        await raiseReleaseTagged(p, 'app', '1.0.2');
        assert.deepEqual(p.notes.map((n) => n.data.tagged), ['app@1.0.1', 'app@1.0.2']);
        assert.deepEqual([releasedByWrite('inWork', 'released'), releasedByWrite('released', 'released'), releasedByWrite(undefined, 'released'), releasedByWrite('released', 'withdrawn')], [true, false, true, false]);
        assert.ok(compareVersions('1.10.0', '1.9.3') > 0);
        assert.equal(compareVersions('2.0.0', '2.0.0+build'), 0);
        assert.ok(compareVersions('1.0.0', '1.0.1') < 0);
    });
});
