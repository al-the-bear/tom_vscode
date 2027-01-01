/**
 * The release watch's rules (collab_execution 09_cex2; utils/releaseWatch.ts), pure.
 *
 *   RWA-1 the events of two snapshots, each raised once: a release phase finished (the release todo's process left a
 *         phase; a release phase todo's current phase moved on, in the manual and the process way), a dependency
 *         deadline at risk, a stale lease, a window gone; the first snapshot raises no phase event
 *   RWA-2 a dependency at risk: a phase deadline from the phase before it, a date deadline within seven days or
 *         passed, a provider later than the deadline; an available one never
 *   RWA-3 nothing new (the times aside) and overdue: a prompt over an hour, a hold unchanged two hours (its time kept
 *         across snapshots), an exchange unanswered 30 minutes
 *   RWA-4 the quiet check's decision: off, behind an error, a check waiting, not quiet yet, nothing new, queued;
 *         the interval from the process setting, the configuration, the default
 *   RWA-5 the check's text: the state call with `since`, the overdue lines, the summary asked every tenth check, the
 *         compacted start; the summary read from an answer
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    checkPrompt, checkSummaryOf, dependencyAtRisk, nothingNew, overdueOf, quietCheckDecision, quietCheckMinutesOf, releasePhaseNumber,
    watchEvents, watchSnapshot, type WatchInput,
} from '../releaseWatch';
import type { ReleaseTodoView, ViewPhaseTodo } from '../releaseTodoView';
import type { ReleaseWay } from '../releaseTodoPlan';

const R = 'app@1.2.0';
const T0 = '2026-12-16T10:00:00.000Z';
const at = (minutes: number): string => new Date(Date.parse(T0) + minutes * 60_000).toISOString();

function phaseTodo(id: string, way: 'manual' | 'process', currentPhase: number, hold?: ViewPhaseTodo['hold']): ViewPhaseTodo {
    return {
        ref: `q/${id}`, id, status: 'group', currentPhase, members: [{ ref: `q/${id}-m`, quest: 'q', id: `${id}-m`, where: 'walked', kind: 'group', status: 'in-progress', state: 'running', phase: Math.max(0, currentPhase) }] as ViewPhaseTodo['members'],
        handChanges: [], way: { way } as unknown as ReleaseWay, run: 'rel-app-1_2_0', ...(hold ? { hold } : {}),
    };
}

function view(position: string, phaseTodos: ViewPhaseTodo[], completed = false): ReleaseTodoView {
    return { quest: 'q', releaseTodo: 'rel', release: R, process: { process: 'tom_specs', position, completed }, phaseTodos, failures: [], overdue: [], findings: [] };
}

const input = (v: ReleaseTodoView, extra: Partial<WatchInput> = {}, now = T0): WatchInput => ({ release: R, view: v, now, ...extra });

describe('the release watch', () => {
    test('RWA-1: events, each once', () => {
        const first = watchSnapshot(input(view('phase2 › s1', [phaseTodo('ph-m', 'manual', 0), phaseTodo('ph-p', 'process', 1)])));
        assert.deepEqual(watchEvents(undefined, first), [], 'nothing on the first snapshot');
        const moved = watchSnapshot(input(view('phase3 › s1', [phaseTodo('ph-m', 'manual', 1), phaseTodo('ph-p', 'process', -1)]), {}, at(1)), first);
        const events = watchEvents(first, moved);
        assert.deepEqual(events.map((e) => [e.kind, e.key]), [['phase-finished', 'phase2'], ['phase-finished', 'ph-m#0'], ['phase-finished', 'ph-p#1']]);
        assert.match(events[0].text, /left phase2 and is at phase3/);
        assert.match(events[1].text, /phase 1 of the release phase todo ph-m is done; its phase hold released phase 2/);
        assert.match(events[2].text, /every phase of it/);
        assert.deepEqual(watchEvents(moved, watchSnapshot(input(view('phase3 › s2', [phaseTodo('ph-m', 'manual', 1), phaseTodo('ph-p', 'process', -1)]), {}, at(2)), moved)), [], 'a step inside a phase is no phase');
        const done = watchSnapshot(input(view('completed', [], true), {}, at(3)), moved);
        assert.match(watchEvents(moved, done)[0].text, /left phase3 and completed/);
        // State events, raised once.
        const withState = (extra: Partial<WatchInput>, minutes: number, prev = first) => watchSnapshot(input(view('phase2 › s1', []), extra, at(minutes)), prev);
        const risky = withState({ dependencies: [{ id: 'DEP-1', byContract: 'phase3' }], staleLeases: ['named://release/app@1.x'], goneWindows: ['web'] }, 5);
        assert.deepEqual(watchEvents(first, risky).map((e) => [e.kind, e.key]), [['deadline-at-risk', 'at-risk@phase2'], ['lease-stale', 'named://release/app@1.x'], ['window-gone', 'web']]);
        const again = withState({ dependencies: [{ id: 'DEP-1', byContract: 'phase3' }], staleLeases: ['named://release/app@1.x'], goneWindows: ['web'] }, 6, risky);
        assert.deepEqual(watchEvents(risky, again), [], 'raised once');
    });

    test('RWA-2: a dependency at risk', () => {
        assert.equal(dependencyAtRisk({ id: 'D', byContract: 'phase4' }, 2, '2026-12-16'), undefined, 'two phases before');
        assert.match(dependencyAtRisk({ id: 'D', byContract: 'phase4' }, 3, '2026-12-16') ?? '', /byContract phase4: the release is at Phase 3/);
        assert.match(dependencyAtRisk({ id: 'D', byImplementation: 'phase7' }, 6, '2026-12-16') ?? '', /byImplementation/);
        assert.match(dependencyAtRisk({ id: 'D', byContract: '2026-12-20' }, 0, '2026-12-16') ?? '', /near/);
        assert.match(dependencyAtRisk({ id: 'D', byContract: '2026-12-01' }, 0, '2026-12-16') ?? '', /passed/);
        assert.equal(dependencyAtRisk({ id: 'D', byContract: '2027-03-01' }, 0, '2026-12-16'), undefined);
        assert.match(dependencyAtRisk({ id: 'D', byContract: '2027-03-01', due: '2027-04-01' }, 0, '2026-12-16') ?? '', /expects it on 2027-04-01/);
        assert.equal(dependencyAtRisk({ id: 'D', byContract: 'phase4', state: 'available' }, 5, '2026-12-16'), undefined);
        assert.equal(dependencyAtRisk({ id: 'D', byContract: 'phase4', status: 'completed' }, 5, '2026-12-16'), undefined);
        assert.deepEqual(['phase3-2', 'phases', 'phaser', undefined].map(releasePhaseNumber), [3, 2, 9, 0]);
    });

    test('RWA-3: nothing new and overdue', () => {
        const wait = { verdict: 'wait' as const, missing: ['q/x'], text: 'waits' };
        const a = watchSnapshot(input(view('phase2 › s1', [phaseTodo('ph', 'manual', 1, wait)]), { running: [{ item: 'i1', since: T0 }], exchanges: [{ id: 'x-1', since: T0 }] }));
        assert.equal(nothingNew(undefined, a), false, 'everything is new at first');
        const b = watchSnapshot(input(view('phase2 › s1', [phaseTodo('ph', 'manual', 1, wait)]), { running: [{ item: 'i1', since: T0 }], exchanges: [{ id: 'x-1', since: T0 }] }, at(130)), a);
        assert.equal(nothingNew(a, b), true, 'the times aside, the same');
        assert.equal(b.waits['ph#1'], T0, 'a hold keeps the time it was first seen');
        assert.deepEqual(overdueOf(b, at(130)), [
            `the prompt of item i1 runs since ${T0}`, `the hold or Wait ph#1 is unchanged since ${T0}`, `the exchange x-1 is unanswered since ${T0}`,
        ]);
        assert.deepEqual(overdueOf(b, at(20)), [], 'nothing overdue yet');
        assert.deepEqual(overdueOf(b, at(40)), [`the exchange x-1 is unanswered since ${T0}`]);
        const c = watchSnapshot(input(view('phase2 › s1', [phaseTodo('ph', 'manual', 1)]), {}, at(131)), b);
        assert.equal(nothingNew(b, c), false, 'the hold released');
    });

    test('RWA-4: the quiet check\'s decision', () => {
        const lane = { checkWaiting: false, error: false };
        const base = { minutes: 10, now: at(30), lane, nothingNew: false, overdue: [] as string[] };
        assert.equal(quietCheckDecision({ ...base, minutes: 0 }), 'off');
        assert.equal(quietCheckDecision({ ...base, lane: { ...lane, error: true } }), 'error', 'never behind an error');
        assert.equal(quietCheckDecision({ ...base, lane: { ...lane, checkWaiting: true } }), 'in flight', 'one check at a time');
        assert.equal(quietCheckDecision({ ...base, lane: { ...lane, lastItemAt: at(25) } }), 'not quiet', 'an item five minutes ago');
        assert.equal(quietCheckDecision({ ...base, since: at(22) }), 'not quiet', 'the last check eight minutes ago');
        assert.equal(quietCheckDecision({ ...base, lane: { ...lane, lastItemAt: at(5) }, nothingNew: true }), 'nothing new');
        assert.equal(quietCheckDecision({ ...base, lane: { ...lane, lastItemAt: at(5) }, nothingNew: true, overdue: ['x'] }), 'queue', 'overdue although nothing new');
        assert.equal(quietCheckDecision({ ...base, lane: { ...lane, lastItemAt: at(5) } }), 'queue');
        assert.deepEqual([quietCheckMinutesOf(5, 20), quietCheckMinutesOf(undefined, 20), quietCheckMinutesOf(undefined, undefined), quietCheckMinutesOf(-3, 1), quietCheckMinutesOf(0, 20)], [5, 20, 10, 0, 0]);
    });

    test('RWA-5: the check\'s text and the summary', () => {
        const text = checkPrompt({ release: R, since: T0, overdue: ['a late thing'], number: 3 });
        assert.match(text, /\*\*Quiet check\*\* of the release app@1\.2\.0 \(check 3\)/);
        assert.match(text, /tomAi_getReleaseState \{release: "app@1\.2\.0", since: "2026-12-16T10:00:00\.000Z"\}/);
        assert.match(text, /Overdue:\n- a late thing/);
        assert.doesNotMatch(text, /## Summary/);
        assert.match(checkPrompt({ release: R, overdue: [], number: 10 }), /End your answer with a section `## Summary`/);
        const compacted = checkPrompt({ release: R, overdue: [], number: 11, compactedFrom: 'phase 3 runs; DEP-1 late' });
        assert.match(compacted, /^Your conversation as the release master of app@1\.2\.0 was compacted[^\n]*\n\nphase 3 runs; DEP-1 late/);
        assert.equal(checkSummaryOf('I looked.\n\n## Summary\n\nphase 3 runs\n'), 'phase 3 runs');
        assert.equal(checkSummaryOf('no summary'), undefined);
        assert.equal(checkSummaryOf(undefined), undefined);
    });
});
