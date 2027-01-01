/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's and the run record's YAML keys */
/**
 * The release master's events, quiet check and timer group (collab_execution 09_cex2): services/releaseWatch.ts, the
 * event additions in utils/todoEvents.ts / services/todoEventRunner.ts, services/releaseTodoControl.ts and
 * services/agentMessageDelivery.ts, on stub ports.
 *
 *   RWS-1 the timer group: written at the release's start (system, owner the release, the quiet check; the phase-hold
 *         re-check in the process way), kept once; removed when the release ended or was withdrawn (no longer among
 *         the running releases); another group left alone
 *   RWS-2 a tick: the state events of two snapshots sent to the release master; a quiet check after the quiet
 *         interval, not right after an event, not behind an error, one at a time, none when nothing is new; the
 *         nothing-new line in the log
 *   RWS-3 the tenth check asks for a summary; the check after it clears the session and starts from the summary
 *   RWS-4 events raised where they happen: a flow-status change of a todo of a release, any change of a dependency
 *         todo, sent only to a release's coordinator (none for a todo of no release, none for what its own `on_event`
 *         covers); a Wait's timeout named as one in the manual way; an event of a withdrawn release dropped
 *   RWS-5 (depriskdedup1) deadlines at risk, once per dependency change and release phase: a tracking-state change
 *         alone (to-file → filed, not available → filed) and an entry missing from one read raise nothing; a later
 *         phase raises one, a changed needed-by raises one; ten entries at risk together are one event with one list
 *         (a table, one row each); the reports are kept through a reload (saveReported / loadReported); delivered and
 *         at risk again is new
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as YAML from 'yaml';

import {
    ensureReleaseTimerGroup, PHASE_HOLD_RECHECK_KIND, QUIET_CHECK_KIND, reconcileReleaseTimerGroups, ReleaseWatch,
    type ReleaseTimerStore, type ReleaseWatchPorts, type WatchedRelease,
} from '../releaseWatch';
import type { TimerGroup } from '../../utils/timerGroups';
import type { TimedRequestSpec } from '../../utils/timedStore';
import type { ReleaseTodoView } from '../../utils/releaseTodoView';
import type { RiskReport, WatchDependency, WatchEvent, WatchInput } from '../../utils/releaseWatch';
import { releaseFollowEvents } from '../../utils/todoEvents';
import { raiseTodoEvents, setTodoEventPorts } from '../todoEventRunner';
import type { RouteTarget } from '../../utils/releaseEventRouting';
import { reportFailure, type ReleaseControlPorts } from '../releaseTodoControl';
import { AgentMessageDelivery, type AgentMessageDeliveryPorts } from '../agentMessageDelivery';

const REL: WatchedRelease = { release: 'app@1.2.0', quest: 'q', releaseTodo: 'rel', lane: 'rel-app-1_2_0', processWay: false };
const T0 = Date.parse('2026-12-16T10:00:00.000Z');
const at = (minutes: number): Date => new Date(T0 + minutes * 60_000);

function store(): ReleaseTimerStore & { list: TimedRequestSpec[]; groupList: TimerGroup[] } {
    const list: TimedRequestSpec[] = [];
    const groupList: TimerGroup[] = [];
    return {
        list, groupList,
        groups: () => groupList,
        setGroup: (name, patch) => { groupList.push({ name, system: !!patch.system, enabled: patch.enabled !== false, ...(patch.owner ? { owner: patch.owner } : {}) }); },
        addEntry: (spec) => { list.push(spec); },
        entries: () => list.map((e) => ({ group: e.group, kind: e.kind })),
        removeGroup: (name) => {
            const i = groupList.findIndex((g) => g.name === name);
            if (i >= 0) { groupList.splice(i, 1); }
            for (let k = list.length - 1; k >= 0; k--) { if (list[k].group === name) { list.splice(k, 1); } }
        },
    };
}

const view = (position: string, currentPhase = 0): ReleaseTodoView => ({
    quest: 'q', releaseTodo: 'rel', release: REL.release, process: { process: 'tom_specs', position, completed: false },
    phaseTodos: [{ ref: 'q/ph', id: 'ph', status: 'group', currentPhase, members: [], handChanges: [] }], failures: [], overdue: [], findings: [],
});

interface World {
    ports: ReleaseWatchPorts;
    events: Array<{ kind: string; key: string }>;
    /** Every event as sent. */
    sent: WatchEvent[];
    /** What saveReported kept, per release. */
    kept: Map<string, Record<string, RiskReport>>;
    checks: string[];
    logs: string[];
    cleared: number;
    state: { view: ReleaseTodoView; extra: Partial<WatchInput>; lastItemAt?: string; error: boolean; checkWaiting: boolean; minutes: number; answers: Record<string, string> };
}

function world(): World {
    const w: World = {
        events: [], sent: [], kept: new Map(), checks: [], logs: [], cleared: 0,
        state: { view: view('phase2 › s1'), extra: {}, error: false, checkWaiting: false, minutes: 10, answers: {} },
        ports: undefined as never,
    };
    w.ports = {
        releases: () => [REL],
        input: async () => ({ release: REL.release, view: w.state.view, ...w.state.extra }),
        lane: () => ({ ...(w.state.lastItemAt ? { lastItemAt: w.state.lastItemAt } : {}), checkWaiting: w.state.checkWaiting, error: w.state.error }),
        quietMinutes: () => w.state.minutes,
        sendEvent: (_r, e) => { w.events.push({ kind: e.kind, key: e.key }); w.sent.push(e); },
        loadReported: (r) => w.kept.get(r.release),
        saveReported: (release, reported) => { if (reported) { w.kept.set(release, JSON.parse(JSON.stringify(reported)) as Record<string, RiskReport>); } else { w.kept.delete(release); } },
        queueCheck: async (_r, text) => { w.checks.push(text); return `c${w.checks.length}`; },
        answerOf: (id) => w.state.answers[id],
        clearSession: () => { w.cleared += 1; },
        log: (line) => { w.logs.push(line); },
    };
    return w;
}

describe('the release master\'s watch', () => {
    test('RWS-1: the timer group', () => {
        const s = store();
        assert.equal(ensureReleaseTimerGroup(s, REL), true);
        assert.deepEqual(s.groupList, [{ name: 'release/app@1.2.0', system: true, enabled: true, owner: { kind: 'release', id: 'app@1.2.0' } }]);
        assert.deepEqual(s.list.map((e) => [e.kind, e.run, e.intervalMinutes, e.group]), [[QUIET_CHECK_KIND, 'rel-app-1_2_0', 1, 'release/app@1.2.0']]);
        assert.equal(ensureReleaseTimerGroup(s, REL), false, 'kept once');
        assert.equal(ensureReleaseTimerGroup(s, { ...REL, processWay: true }), true, 'the process way adds the phase-hold re-check');
        assert.deepEqual(s.list.map((e) => e.kind).sort(), [PHASE_HOLD_RECHECK_KIND, QUIET_CHECK_KIND]);
        s.setGroup('quest-keeper', { system: true, owner: { kind: 'quest-keeper', id: 'q' } });
        const other: WatchedRelease = { ...REL, release: 'lib@2.0.0', lane: 'rel-lib-2_0_0' };
        assert.deepEqual(reconcileReleaseTimerGroups(s, [REL, other]), { written: ['lib@2.0.0'], removed: [] }, 'the start of another release');
        assert.deepEqual(reconcileReleaseTimerGroups(s, [other]), { written: [], removed: ['app@1.2.0'] }, 'app@1.2.0 ended or was withdrawn');
        assert.deepEqual(s.groupList.map((g) => g.name).sort(), ['quest-keeper', 'release/lib@2.0.0']);
        assert.ok(!s.list.some((e) => e.group === 'release/app@1.2.0'), 'its entries went with it');
    });

    test('RWS-2: a tick', async () => {
        const w = world();
        const watch = new ReleaseWatch(w.ports, at(0));
        assert.equal((await watch.tick(REL, at(1))).check, 'not quiet', 'right after the start');
        assert.equal((await watch.tick(REL, at(12))).check, 'nothing new', 'quiet, and nothing changed since the first look');
        w.state.extra = { exchanges: [{ id: 'x-1', since: at(12).toISOString() }] };
        const quiet = await watch.tick(REL, at(13));
        assert.equal(quiet.check, 'queue', 'quiet, and something new');
        assert.match(w.checks[0], /Quiet check\*\* of the release app@1\.2\.0 \(check 1\)/);
        w.state.checkWaiting = true;
        assert.equal((await watch.tick(REL, at(30))).check, 'in flight', 'one check waiting at a time');
        w.state.checkWaiting = false;
        assert.equal((await watch.tick(REL, at(31))).check, 'nothing new');
        assert.ok(w.logs.some((l) => /app@1\.2\.0: nothing new/.test(l)), 'one line in the log');
        // An event: sent, and the lane is not quiet after it.
        w.state.view = view('phase3 › s1', 1);
        w.state.extra = { staleLeases: ['named://release/app@1.x'] };
        const evented = await watch.tick(REL, at(45));
        assert.deepEqual(w.events, [{ kind: 'phase-finished', key: 'phase2' }, { kind: 'phase-finished', key: 'ph#0' }, { kind: 'lease-stale', key: 'named://release/app@1.x' }]);
        assert.equal(evented.check, 'not quiet', 'not after an event');
        w.state.error = true;
        w.state.extra = { ...w.state.extra, goneWindows: ['web'] };
        assert.equal((await watch.tick(REL, at(70))).check, 'error', 'never queued behind an error');
        assert.equal(w.events.at(-1)?.kind, 'window-gone', 'the events still go');
        w.state.error = false;
        w.state.minutes = 0;
        assert.equal((await watch.tick(REL, at(90))).check, 'off');
        assert.equal(w.checks.length, 1);
    });

    test('RWS-3: compaction after every tenth check', async () => {
        const w = world();
        const watch = new ReleaseWatch(w.ports, at(0));
        for (let n = 1; n <= 10; n++) {
            w.state.extra = { exchanges: [{ id: `x-${n}`, since: at(n * 20).toISOString() }] };
            assert.equal((await watch.tick(REL, at(n * 20))).check, 'queue', `check ${n}`);
        }
        assert.match(w.checks[9], /\(check 10\)[\s\S]*## Summary/);
        assert.doesNotMatch(w.checks[8], /## Summary/);
        w.state.answers.c10 = 'Looked.\n\n## Summary\n\nphase 2 runs; DEP-1 late';
        w.state.extra = { exchanges: [{ id: 'x-11', since: at(220).toISOString() }] };
        assert.equal((await watch.tick(REL, at(220))).check, 'queue');
        assert.equal(w.cleared, 1, 'the session cleared');
        assert.match(w.checks[10], /^Your conversation as the release master of app@1\.2\.0 was compacted[\s\S]*phase 2 runs; DEP-1 late[\s\S]*\(check 11\)/);
    });

    test('RWS-4: events raised where they happen', async () => {
        const before = { id: 't1', status: 'in-progress', processes: [{ process: 'tracking', owner: 'q', status: 'filed' }] };
        const after = { ...before, processes: [{ process: 'tracking', owner: 'q', status: 'accepted' }] };
        assert.deepEqual(releaseFollowEvents('q', before as never, after as never).map((e) => e.kind), ['flow-status']);
        const covered = { ...after, on_event: [{ when: 'flow', flow: 'tracking', notify: true }] };
        assert.deepEqual(releaseFollowEvents('q', before as never, covered as never), [], 'its own on_event covers it');
        const dep = { id: 'd1', status: 'not-started', source: 'tomspecs:app/releases/1.2.0/app.prm.tomspecs.yaml#DEP-2', comprised_of: ['a'] };
        assert.deepEqual(releaseFollowEvents('q', dep as never, { ...dep, comprised_of: ['a', 'b'] } as never).map((e) => e.kind), ['dependency-changed'], 'a provider changing a dependency group');
        assert.deepEqual(releaseFollowEvents('q', dep as never, { ...dep, status: 'completed' } as never).map((e) => e.kind), ['dependency-changed']);
        assert.deepEqual(releaseFollowEvents('q', dep as never, { ...dep, status: 'failed' } as never), [], 'the failure is the failure event\'s');
        // The runner: only to a release's coordinator.
        const sent: Array<{ run: string; event: unknown }> = [];
        const routes: Record<string, RouteTarget[]> = {
            t1: [{ quest: 'q', run: 'rel-app-1_2_0', role: 'release_master', category: 'release-master', release: 'app@1.2.0' }],
            t2: [{ quest: 'q', run: 'quest-master', role: 'quest_master', category: 'quest-master' }],
        };
        setTodoEventPorts({
            currentRun: () => 'default', unblock: () => undefined, send: () => undefined, log: () => undefined,
            route: (_q, id) => routes[id] ?? [],
            sendEvent: (t, _text, data) => { sent.push({ run: t.run, event: data.event }); },
        });
        try {
            raiseTodoEvents('q', before as never, after as never);
            raiseTodoEvents('q', { ...before, id: 't2' } as never, { ...after, id: 't2' } as never);
            assert.deepEqual(sent, [{ run: 'rel-app-1_2_0', event: 'flow-status' }], 'none to the quest master of a todo of no release');
        } finally { setTodoEventPorts(undefined); }
        // A Wait's timeout in the manual way.
        const record = YAML.stringify({ way: 'manual', run: 'rel-app-1_2_0', release_todo: 'rel', release: 'app@1.2.0', lane: [{ key: 'wait:ph#1', item: 'w1' }, { key: 'group:q/g', item: 'g1' }] });
        const told: Array<Record<string, unknown>> = [];
        const ports = { records: () => [{ phaseTodo: 'ph', text: record }], sendEvent: (_q: string, _t: string, _text: string, data: Record<string, unknown>) => { told.push(data); } } as unknown as ReleaseControlPorts;
        reportFailure(ports, 'q', 'w1', 'timed out after 60 minutes');
        reportFailure(ports, 'q', 'g1', 'a turn failed');
        assert.deepEqual(told.map((d) => [d.kind, d.phase]), [['wait-timeout', 1], ['release-item-failed', undefined]]);
        // An event of a withdrawn release dropped.
        const queued: string[] = [];
        const delivery = new AgentMessageDelivery({
            store: { exchanges: () => [], open: () => { throw new Error('no'); }, delivered: () => undefined, close: () => undefined },
            windowQuest: () => 'q', questWindowOpen: () => true,
            queue: { waitingItem: () => undefined, runningTaker: () => undefined, enqueue: async (run: string) => { queued.push(run); return 'i'; } } as unknown as AgentMessageDeliveryPorts['queue'],
            toInbox: () => undefined, supervisorsHere: () => [], reminderMinutes: () => 0, now: () => at(0),
            releaseStatus: (r: string) => (r === 'old@1.0.0' ? 'withdrawn' : 'inWork'),
        } as unknown as AgentMessageDeliveryPorts);
        assert.deepEqual(await delivery.sendEvent({ quest: 'q', run: 'rel-old-1_0_0' }, 'x', { release: 'old@1.0.0' }), { delivered: 'dropped' });
        assert.equal((await delivery.sendEvent({ quest: 'q', run: 'rel-app-1_2_0' }, 'x', { release: 'app@1.2.0' })).delivered, 'buffered', 'no turn, no digest: an item at the burst\'s end (relevt1)');
        await delivery.flushEvents();
        assert.deepEqual(queued, ['rel-app-1_2_0']);
    });
    test('RWS-5: deadlines at risk, once per dependency change and phase', async () => {
        const w = world();
        let watch = new ReleaseWatch(w.ports, at(0));
        const risks = (): WatchEvent[] => w.sent.filter((e) => e.kind === 'deadline-at-risk');
        const dep = (id: string, extra: Partial<WatchDependency> = {}): WatchDependency => ({
            id, title: `Interface ${id}`, interface: `IIS/externalInterfaces/${id}`, provider: 'PRV-PROV-1', byContract: 'phase4', state: 'to-file', ...extra,
        });
        w.state.view = view('phase3 › s1');
        w.state.extra = { dependencies: [dep('DEP-1')] };
        await watch.tick(REL, at(1));
        assert.equal(risks().length, 1, 'reported');
        assert.deepEqual(risks()[0].entries, ['DEP-1']);
        assert.equal(risks()[0].key, 'at-risk@phase3', 'one list per release and phase');

        // A status change alone raises nothing: to-file → filed, not available → filed.
        w.state.extra = { dependencies: [dep('DEP-1', { state: 'filed' })] };
        await watch.tick(REL, at(2));
        w.state.extra = { dependencies: [dep('DEP-1', { state: undefined })] };
        await watch.tick(REL, at(3));
        w.state.extra = { dependencies: [dep('DEP-1', { state: 'filed', status: 'in-progress' })] };
        await watch.tick(REL, at(4));
        // A read of the PRM that found nothing (written meanwhile) drops no report.
        w.state.extra = { dependencies: [] };
        await watch.tick(REL, at(5));
        w.state.extra = { dependencies: [dep('DEP-1', { state: 'filed' })] };
        await watch.tick(REL, at(6));
        assert.equal(risks().length, 1, 'a status change or a missing read raises nothing');

        // A later phase of the release raises one.
        w.state.view = view('phase4 › s1');
        await watch.tick(REL, at(7));
        assert.equal(risks().length, 2, 'the release moved to a later phase');
        assert.equal(risks()[1].key, 'at-risk@phase4');
        await watch.tick(REL, at(8));
        assert.equal(risks().length, 2, 'once in that phase');

        // A changed needed-by raises one.
        w.state.extra = { dependencies: [dep('DEP-1', { state: 'filed', byContract: 'phase5' })] };
        await watch.tick(REL, at(9));
        assert.equal(risks().length, 3, 'the needed-by phase changed');
        assert.match(risks()[2].text, /\| DEP-1 — Interface DEP-1 \| IIS\/externalInterfaces\/DEP-1 \| byContract phase5 \| PRV-PROV-1, filed \|/);

        // Ten entries at risk together: one event, one list.
        const ten = Array.from({ length: 10 }, (_, i) => dep(`DEP-${i + 10}`));
        w.state.extra = { dependencies: [dep('DEP-1', { state: 'filed', byContract: 'phase5' }), ...ten] };
        await watch.tick(REL, at(10));
        assert.equal(risks().length, 4, 'one event');
        const list = risks()[3];
        assert.deepEqual(list.entries, ten.map((d) => d.id), 'only the new rows');
        assert.equal(list.text.split('\n').filter((l) => /^\| DEP-/.test(l)).length, 10, 'one table row each');
        assert.match(list.text, /10 dependency changes are newly at risk/);

        // Kept through a reload: a new watch starts from the kept reports and raises nothing.
        assert.deepEqual(Object.keys(w.kept.get(REL.release) ?? {}).sort(), ['DEP-1', ...ten.map((d) => d.id)].sort());
        watch = new ReleaseWatch(w.ports, at(11));
        await watch.tick(REL, at(12));
        assert.equal(risks().length, 4, 'nothing again after a reload');

        // Delivered, then at risk again: new.
        w.state.extra = { dependencies: [dep('DEP-1', { state: 'available', byContract: 'phase5' }), ...ten] };
        await watch.tick(REL, at(13));
        assert.equal(w.kept.get(REL.release)!['DEP-1'], undefined, 'delivered: the report goes');
        w.state.extra = { dependencies: [dep('DEP-1', { state: 'filed', byContract: 'phase5' }), ...ten] };
        await watch.tick(REL, at(14));
        assert.equal(risks().length, 5, 'not delivered again: reported again');
        assert.deepEqual(risks()[4].entries, ['DEP-1']);

        // The release ended: its reports go.
        watch.forget(REL.release);
        assert.equal(w.kept.has(REL.release), false);
    });
});
