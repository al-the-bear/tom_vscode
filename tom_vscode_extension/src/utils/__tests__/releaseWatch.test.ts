/**
 * The release watch's rules (collab_execution 09_cex2; utils/releaseWatch.ts), pure.
 *
 *   RWA-1 the events of two snapshots, each raised once: a release phase finished (the release todo's process left a
 *         phase; a release phase todo's current phase moved on, in the manual and the process way), a dependency
 *         deadline at risk, a stale lease, a window gone; the first snapshot raises no phase event
 *   RWA-2 a dependency at risk: a phase deadline from the phase before it, a date deadline within seven days or
 *         passed, a provider later than the deadline; an available one never
 *   RWA-3 (relevt2) the quiet check is gone: the module exports no check decision, interval or check text, and a
 *         snapshot holds no waits, running prompts or exchanges (what a quiet release waits on is the user's, in Needs
 *         attention)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import * as releaseWatch from '../releaseWatch';
import { dependencyAtRisk, releasePhaseNumber, watchEvents, watchSnapshot, type WatchInput } from '../releaseWatch';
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

    test('RWA-3: the quiet check is gone', () => {
        for (const gone of ['quietCheckDecision', 'quietCheckMinutesOf', 'DEFAULT_QUIET_CHECK_MINUTES', 'checkPrompt', 'checkSummaryOf', 'overdueOf', 'nothingNew', 'COMPACT_EVERY_CHECKS']) {
            assert.equal(gone in releaseWatch, false, `${gone} is not exported`);
        }
        const wait = { verdict: 'wait' as const, missing: ['q/x'], text: 'waits' };
        const snap = watchSnapshot(input(view('phase2 › s1', [phaseTodo('ph', 'manual', 1, wait)])));
        assert.deepEqual(Object.keys(snap).sort(), ['at', 'atRisk', 'failures', 'goneWindows', 'members', 'newRisks', 'phase', 'phaseTodos', 'processCompleted', 'release', 'reported', 'staleLeases']);
        assert.deepEqual(snap.phaseTodos.ph, { currentPhase: 1, hold: 'wait' }, 'the hold is still seen');
    });
});
