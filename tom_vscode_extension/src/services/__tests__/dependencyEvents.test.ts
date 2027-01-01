/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The `on_event` action `dependency_update` (services/dependencyEvents.ts), through the todo event runner with the
 * real release routing over an in-memory index.
 *
 *   DEV-1 a generated todo's `source` read: the release, the PRM and the entry; anything else is none
 *   DEV-2 an event on a generated todo (a provider's quest) queued for the release_master in the owner's release run,
 *         once — not for the provider's own release the todo's group belongs to; its text runs tomAi_syncDependencies
 *         with askProposals and lists the todo
 *   DEV-3 the owner's release run not open: the owner's quest master gets it
 *   DEV-4 the owner's window closed: the delivery writes the event item into the owner quest's inbox
 *   DEV-5 coalescing: a second event of the same PRM joins the waiting item as one update listing both todos (a todo
 *         listed again takes its latest change), the other events of the item kept; another PRM is no merge
 *   DEV-6 a todo whose source names no PRM entry: nothing queued for a release, the quest master told
 *
 * The update run by the extension itself (relevt3, services/dependencyAutoSync.ts), with a fake sync port and fake
 * timers, taken where the owner's window places the event (AgentMessageDelivery.placeEvent's `takeEvent`):
 *
 *   DAS-1 a status-only update: the sync runs once, no event; one record line naming what changed and what was applied
 *   DAS-2 an update with a proposal (and a finding, a failed entry): one event for the release master carrying the
 *         result — what was applied, the proposal, the finding, the failure — and no instruction to run the update again
 *   DAS-3 a burst of updates of one release: one run after the quiet window, the todos collected; another release runs
 *         on its own
 *   DAS-4 a refused write (revision conflict): one event naming the refusal
 *   DAS-5 the update cannot run here (no tomspecs binary; a write it cannot attribute): today's event with the reason
 *   DAS-6 a running step that writes the PRM defers the run until it ends; after the longest wait, today's event
 *   DAS-7 an event the automatic update placed (`synced`) is placed, never taken again, and never merged into a
 *         waiting update
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { mergeDependencyUpdate, parseDependencySource, queueDependencyUpdate, type DependencyUpdateData } from '../dependencyEvents';
import { DependencyAutoSync, DEFER_RETRY_MS, MAX_DEFER_MS, SYNC_DEBOUNCE_MS, type DependencyAutoSyncPorts, type DependencySyncAnswer } from '../dependencyAutoSync';
import { raiseTodoEvents, setTodoEventPorts } from '../todoEventRunner';
import { AgentMessageDelivery } from '../agentMessageDelivery';
import { routeEvent, type RouteRuns, type RoutingIndex, type RoutingRecord, type RouteTarget } from '../../utils/releaseEventRouting';
import { combineEvents, type AgentMessageMeta } from '../../utils/agentMessages';
import type { EventTodo } from '../../utils/todoEvents';

const SOURCE = 'tomspecs:uam/tom_specs/releases/1.2.0/tom_uam.prm.tomspecs.yaml#DEP-3';
const LANE = 'rel-tom_uam-1_2_0';

/** The owner quest `uam` (product tom_uam, its release todo with a process in LANE) and the provider quest `core`. */
function index(opts: { laneOpen?: boolean } = {}): RoutingIndex {
    const records: RoutingRecord[] = [
        { quest: 'uam', id: 'rel120', entry: { id: 'rel120', group_kind: 'release', release: 'tom_uam@1.2.0', status: 'in-progress', processes: [{ process: 'tom_specs', run: LANE, position: { levels: [{ completed: opts.laneOpen === false }] } }] } },
        { quest: 'core', id: 'corerel', entry: { id: 'corerel', group_kind: 'release', release: 'tom_core@3.0.0', status: 'in-progress', comprised_of: ['dep1'] } },
        { quest: 'core', id: 'dep1', entry: { id: 'dep1', title: 'The audit export endpoint', status: 'in-progress', source: SOURCE } },
        { quest: 'core', id: 'dep2', entry: { id: 'dep2', title: 'The import endpoint', status: 'in-progress', source: SOURCE.replace('DEP-3', 'DEP-4') } },
        { quest: 'core', id: 'plain', entry: { id: 'plain', status: 'in-progress' } },
    ];
    return {
        record: (q, id) => records.find((r) => r.quest === q && r.id === id),
        parents: (r) => records.filter((p) => Array.isArray(p.entry.comprised_of) && (p.entry.comprised_of as string[]).includes(r.id) && p.quest === r.quest),
        productQuest: (p) => ({ tom_uam: 'uam', tom_core: 'core' } as Record<string, string>)[p],
        liveRecords: (q) => records.filter((r) => r.quest === q),
    };
}

interface Sent { target: RouteTarget; text: string; data: Record<string, unknown> }

function runnerPorts(idx: RoutingIndex, sent: Sent[], log: string[] = [], runs?: RouteRuns) {
    return {
        currentRun: () => 'default',
        unblock: () => undefined,
        send: () => undefined,
        route: (q: string, id: string) => routeEvent(q, id, idx, runs),
        sendEvent: (target: RouteTarget, text: string, data: Record<string, unknown>) => { sent.push({ target, text, data }); },
        log: (l: string) => { log.push(l); },
        notify: () => undefined,
    };
}

const tick = (): Promise<void> => new Promise((r) => setImmediate(r));

const depTodo = (over: Partial<EventTodo> = {}): EventTodo => ({
    id: 'dep1', title: 'The audit export endpoint', status: 'not-started', source: SOURCE,
    on_event: [{ when: 'status', action: ['dependency_update'] }], ...over,
});

describe('the dependency_update event', () => {
    test('DEV-1: the source read', () => {
        assert.deepEqual(parseDependencySource(SOURCE), { release: 'tom_uam@1.2.0', prm: 'uam/tom_specs/releases/1.2.0/tom_uam.prm.tomspecs.yaml', entry: 'DEP-3' });
        assert.equal(parseDependencySource('tomspecs:uam/x.yaml#DEP-3'), undefined);
        assert.equal(parseDependencySource(undefined), undefined);
    });

    test('DEV-2: queued once, for the release master in the owner\'s release run', async (t) => {
        const sent: Sent[] = [];
        setTodoEventPorts(runnerPorts(index(), sent));
        t.after(() => setTodoEventPorts(undefined));
        const before = depTodo();
        raiseTodoEvents('core', before, { ...before, status: 'in-progress' });
        await tick();
        const updates = sent.filter((s) => s.data.event === 'dependency_update');
        assert.equal(updates.length, 1, 'one item, for the owner\'s release only');
        assert.deepEqual([updates[0].target.quest, updates[0].target.run, updates[0].target.role], ['uam', LANE, 'release_master']);
        const data = updates[0].data as unknown as DependencyUpdateData;
        assert.deepEqual([data.release, data.prm, data.todos.map((x) => [x.todo, x.entry])], ['tom_uam@1.2.0', 'uam/tom_specs/releases/1.2.0/tom_uam.prm.tomspecs.yaml', [['core/dep1', 'DEP-3']]]);
        assert.match(updates[0].text, /Event for the release master of tom_uam@1\.2\.0/);
        assert.match(updates[0].text, /tomAi_syncDependencies \{release: "tom_uam@1\.2\.0", askProposals: true\}/);
        assert.match(updates[0].text, /`core\/dep1` — The audit export endpoint \(DEP-3\): status not-started → in-progress/);
    });

    test('DEV-3: no open release run: the owner\'s quest master', async () => {
        const sent: Sent[] = [];
        const out = await queueDependencyUpdate(runnerPorts(index({ laneOpen: false }), sent), 'core', depTodo(), { kind: 'status', from: 'a', to: 'b' });
        assert.equal(out.sentTo, 'uam/quest-master');
        assert.equal(sent[0].target.role, 'quest_master');
        assert.match(sent[0].text, /Event for the quest master.*tom_uam@1\.2\.0 has no open release run/);
    });

    test('DEV-4: the owner\'s window closed: its inbox', async () => {
        const inbox: Array<{ quest: string; run: string; body: string; meta: AgentMessageMeta }> = [];
        const enqueued: string[] = [];
        const delivery = new AgentMessageDelivery({
            store: { exchanges: () => [], open: () => { throw new Error('no exchange for an event'); }, delivered: () => undefined, close: () => undefined } as never,
            windowQuest: () => 'core',
            questWindowOpen: (q) => q === 'core',
            queue: {
                waitingItem: () => undefined, runningTaker: () => undefined, messageWaiting: () => false, messageRunning: () => false,
                enqueue: async (run) => { enqueued.push(run); return 'i1'; }, waitingMessages: () => [], replaceReminder: () => false,
            },
            toInbox: (quest, run, body, meta) => { inbox.push({ quest, run, body, meta }); },
            supervisorsHere: () => [],
            reminderMinutes: () => 0,
            now: () => new Date(2026, 11, 25),
        });
        const ports = {
            ...runnerPorts(index(), []),
            sendEvent: async (target: RouteTarget, text: string, data: Record<string, unknown>) => { await delivery.sendEvent({ quest: target.quest, run: target.run }, text, { data, release: target.release }); },
        };
        await queueDependencyUpdate(ports, 'core', depTodo(), { kind: 'status', from: 'a', to: 'b' });
        assert.deepEqual(enqueued, [], 'not queued in the provider\'s window');
        assert.equal(inbox.length, 1);
        assert.deepEqual([inbox[0].quest, inbox[0].run, inbox[0].meta.kind, inbox[0].meta.release], ['uam', LANE, 'event', 'tom_uam@1.2.0']);
        assert.equal((inbox[0].meta.data as DependencyUpdateData).event, 'dependency_update');
    });

    test('DEV-5: coalescing', async () => {
        const sent: Sent[] = [];
        const ports = runnerPorts(index(), sent);
        await queueDependencyUpdate(ports, 'core', depTodo(), { kind: 'status', from: 'not-started', to: 'in-progress' });
        await queueDependencyUpdate(ports, 'core', depTodo({ id: 'dep2', title: 'The import endpoint', source: SOURCE.replace('DEP-3', 'DEP-4') }), { kind: 'member_added', member: 'x' });
        await queueDependencyUpdate(ports, 'core', depTodo(), { kind: 'status', from: 'in-progress', to: 'completed' });
        assert.equal(sent.length, 3, 'three events sent; the queue joins them');
        const meta = (s: Sent): AgentMessageMeta => ({ kind: 'event', from: 'extension', release: s.target.release, data: s.data });
        // The waiting item holds the first update and another event of the release.
        const other = { meta: { kind: 'event' as const, from: 'extension', release: 'tom_uam@1.2.0', data: { todo: 'uam/x', event: 'failed' } }, body: 'The todo failed.' };
        let waiting = combineEvents({ meta: meta(sent[0]), body: sent[0].text }, other);
        for (const next of sent.slice(1)) {
            waiting = mergeDependencyUpdate(waiting, { meta: meta(next), body: next.text }) ?? assert.fail('merged');
        }
        assert.equal(waiting.meta.events, 2, 'one update and the other event');
        const data = (waiting.meta.data as unknown[])[0] as DependencyUpdateData;
        assert.deepEqual(data.todos.map((x) => [x.todo, x.entry, x.change]), [
            ['core/dep2', 'DEP-4', 'member added: x'],
            ['core/dep1', 'DEP-3', 'status in-progress → completed'],
        ], 'each todo once, its latest change');
        const parts = waiting.body.split('\n\n---\n\n');
        assert.equal(parts.length, 2);
        assert.match(parts[0], /2 todos filed for its dependency changes changed/);
        assert.equal((parts[0].match(/tomAi_syncDependencies/g) ?? []).length, 1, 'the update named once');
        assert.equal(parts[1], 'The todo failed.');
        // Another PRM: no merge (the queue joins it as any event).
        const elsewhere = { ...sent[0].data, prm: 'uam/tom_specs/releases/1.3.0/tom_uam.prm.tomspecs.yaml' };
        assert.equal(mergeDependencyUpdate(waiting, { meta: { ...meta(sent[0]), data: elsewhere }, body: 'x' }), undefined);
        assert.equal(mergeDependencyUpdate(other, { meta: meta(sent[0]), body: sent[0].text }), undefined, 'an item without the update');
    });

    test('DEV-6: a source naming no PRM entry', async () => {
        const sent: Sent[] = [];
        const log: string[] = [];
        const out = await queueDependencyUpdate(runnerPorts(index(), sent, log), 'core', { id: 'plain', title: 'Plain', on_event: [] }, { kind: 'status', from: 'a', to: 'b' });
        assert.match(out.note ?? '', /names no PRM entry/);
        assert.equal(sent.length, 1);
        assert.deepEqual([sent[0].target.quest, sent[0].target.run], ['core', 'quest-master']);
        assert.match(sent[0].text, /names no dependency change of a PRM/);
        assert.ok(log.some((l) => l.includes('names no PRM entry')));
    });
});

// ---------------------------------------------------------------------------
// The update run by the extension itself (relevt3)
// ---------------------------------------------------------------------------

interface SyncWorld {
    sync: DependencyAutoSync;
    calls: string[];
    placed: Array<{ run: string; body: string; meta: AgentMessageMeta }>;
    records: string[];
    answers: Record<string, DependencySyncAnswer>;
    step: { writing: boolean };
    /** Advance the fake clock by `ms`, firing the timers due (and their runs). */
    advance(ms: number): Promise<void>;
    /** A placed dependency update of `release` with `todos` (as the owner's window places it). */
    update(release: string, todo: string, change: string): boolean;
}

function syncWorld(): SyncWorld {
    let now = Date.parse('2027-01-01T10:00:00Z');
    let timers: Array<{ at: number; fn: () => void; cancelled: boolean }> = [];
    const w = {
        calls: [] as string[], placed: [] as SyncWorld['placed'], records: [] as string[], answers: {} as Record<string, DependencySyncAnswer>, step: { writing: false },
    } as SyncWorld;
    const ports: DependencyAutoSyncPorts = {
        sync: async (release) => { w.calls.push(release); return w.answers[release] ?? { ok: true, entries: [{ entry: 'DEP-3', ok: true }], created: [], prmWrites: [{}], findings: [], proposals: [] }; },
        stepWritesPrm: () => w.step.writing,
        place: async (run, body, meta) => { w.placed.push({ run, body, meta }); },
        record: (_release, _quest, _run, line) => { w.records.push(line); },
        log: () => undefined,
        setTimer: (ms, fn) => { const t = { at: now + ms, fn, cancelled: false }; timers.push(t); return { cancel: () => { t.cancelled = true; } }; },
        now: () => new Date(now),
    };
    w.sync = new DependencyAutoSync(ports);
    w.advance = async (ms) => {
        const end = now + ms;
        for (;;) {
            const due = timers.filter((t) => !t.cancelled && t.at <= end).sort((a, b) => a.at - b.at)[0];
            if (!due) { break; }
            now = due.at;
            timers = timers.filter((t) => t !== due);
            due.fn();
            for (let i = 0; i < 5; i++) { await tick(); }
        }
        now = end;
    };
    w.update = (release, todo, change) => {
        const [product, version] = release.split('@');
        const data: DependencyUpdateData = {
            event: 'dependency_update', todo, category: 'release-master', release, prm: `${product}/tom_specs/releases/${version}/${product}.prm.tomspecs.yaml`,
            quest: 'uam', run: LANE, role: 'release_master', todos: [{ todo, entry: 'DEP-3', change }],
        };
        return w.sync.take(LANE, { kind: 'event', from: 'extension', data, release });
    };
    return w;
}

describe('the dependency update run by the extension (relevt3)', () => {
    test('DAS-1: a status-only update is applied without an event, and recorded', async () => {
        const w = syncWorld();
        assert.equal(w.update('tom_uam@1.2.0', 'core/dep1', 'status in-work → available'), true, 'taken');
        await w.advance(SYNC_DEBOUNCE_MS - 1);
        assert.deepEqual(w.calls, [], 'not before the quiet window');
        await w.advance(1);
        assert.deepEqual(w.calls, ['tom_uam@1.2.0']);
        assert.deepEqual(w.placed, [], 'no event: nothing needs the release master');
        assert.equal(w.records.length, 1);
        assert.match(w.records[0], /^Dependency update of tom_uam@1\.2\.0 applied by the extension \(DEP-3 status in-work → available\): 1 entry, 0 todos created, 1 PRM write; nothing needs a decision$/);
    });

    test('DAS-2: a proposal: one event with the result', async () => {
        const w = syncWorld();
        w.answers['tom_uam@1.2.0'] = {
            ok: false, entries: [{ entry: 'DEP-3', ok: true }, { entry: 'DEP-4', ok: false }], created: [{}], prmWrites: [{}, {}],
            proposals: [{ kind: 'interfaceChanged', entry: 'DEP-3', detail: 'the provider changed the export endpoint' }],
            findings: [{ code: 'UNFILED', message: 'DEP-5 has no todo' }],
            failed: [{ entry: 'DEP-4', error: 'the quest core has no window', rolledBack: true }],
        };
        w.update('tom_uam@1.2.0', 'core/dep1', 'status in-work → available');
        await w.advance(SYNC_DEBOUNCE_MS);
        assert.equal(w.calls.length, 1);
        assert.equal(w.placed.length, 1, 'one event');
        const e = w.placed[0];
        assert.equal(e.run, LANE);
        const data = e.meta.data as Record<string, unknown>;
        assert.equal(data.synced, 'judgement');
        assert.deepEqual((data.result as DependencySyncAnswer).proposals?.map((p) => p.kind), ['interfaceChanged'], 'the result carried');
        assert.match(e.body, /Event for the release master of tom_uam@1\.2\.0/);
        assert.match(e.body, /run by the extension/);
        assert.match(e.body, /\*\*Applied:\*\* 2 entries, 1 todo created, 2 PRM writes\./);
        assert.match(e.body, /\*\*Proposals\*\*[\s\S]*- interfaceChanged DEP-3: the provider changed the export endpoint/);
        assert.match(e.body, /\*\*Check findings:\*\*\n- UNFILED: DEP-5 has no todo/);
        assert.match(e.body, /\*\*Failed entries\*\*[\s\S]*- DEP-4: the quest core has no window/);
        assert.match(e.body, /the update itself does not need to be run again/);
        assert.match(w.records[0], /the release master decides 1 proposal\(s\), 1 finding\(s\), 1 failed entry$/);
    });

    test('DAS-3: a burst runs once', async () => {
        const w = syncWorld();
        w.update('tom_uam@1.2.0', 'core/dep1', 'status a → b');
        await w.advance(10_000);
        w.update('tom_uam@1.2.0', 'core/dep2', 'status c → d');
        await w.advance(10_000);
        w.update('tom_uam@1.2.0', 'core/dep1', 'status b → e');
        w.update('tom_uam@2.0.0', 'core/dep9', 'status x → y');
        assert.deepEqual(w.sync.waiting().sort(), ['tom_uam@1.2.0', 'tom_uam@2.0.0']);
        await w.advance(SYNC_DEBOUNCE_MS);
        assert.deepEqual(w.calls.sort(), ['tom_uam@1.2.0', 'tom_uam@2.0.0'], 'once per release');
        assert.match(w.records.find((r) => r.includes('1.2.0'))!, /\(DEP-3 status c → d; DEP-3 status b → e\)/, 'the todos collected, a todo listed again takes its latest change');
    });

    test('DAS-4: a refused write raises an event naming it', async () => {
        const w = syncWorld();
        w.answers['tom_uam@1.2.0'] = { ok: false, code: 'revisionConflict', error: 'the PRM changed since it was read' };
        w.update('tom_uam@1.2.0', 'core/dep1', 'status a → b');
        await w.advance(SYNC_DEBOUNCE_MS);
        assert.equal(w.placed.length, 1);
        assert.equal((w.placed[0].meta.data as Record<string, unknown>).synced, 'refused');
        assert.match(w.placed[0].body, /\*\*The update was refused\*\* \(`revisionConflict`\): the PRM changed since it was read\. Nothing of it was applied\./);
        assert.match(w.records[0], /refused \(revisionConflict\)/);
    });

    test('DAS-5: the update cannot run here: today\'s event with the reason', async () => {
        for (const [code, error] of [['binaryMissing', 'no tomspecs for this platform'], ['noActiveChangeItem', 'the write needs change items']]) {
            const w = syncWorld();
            w.answers['tom_uam@1.2.0'] = { ok: false, code, error };
            w.update('tom_uam@1.2.0', 'core/dep1', 'status a → b');
            await w.advance(SYNC_DEBOUNCE_MS);
            assert.equal(w.placed.length, 1, code);
            const e = w.placed[0];
            assert.equal((e.meta.data as Record<string, unknown>).synced, 'fallback');
            assert.match(e.body, /Run `tomAi_syncDependencies \{release: "tom_uam@1\.2\.0", askProposals: true\}`/, 'today\'s text');
            assert.match(e.body, new RegExp(`\\*The extension did not run it itself:\\* ${code}: ${error}\\.`));
            assert.equal((e.body.match(/Event for the release master/g) ?? []).length, 1, 'one head');
        }
    });

    test('DAS-6: a step writing the PRM defers the run', async () => {
        const w = syncWorld();
        w.step.writing = true;
        w.update('tom_uam@1.2.0', 'core/dep1', 'status a → b');
        await w.advance(SYNC_DEBOUNCE_MS + 3 * DEFER_RETRY_MS);
        assert.deepEqual(w.calls, [], 'not while the step runs');
        w.step.writing = false;
        await w.advance(DEFER_RETRY_MS);
        assert.deepEqual(w.calls, ['tom_uam@1.2.0'], 'once the step ended');
        // A step that never ends: after the longest wait, today's event.
        const v = syncWorld();
        v.step.writing = true;
        v.update('tom_uam@1.2.0', 'core/dep1', 'status a → b');
        await v.advance(SYNC_DEBOUNCE_MS + MAX_DEFER_MS + DEFER_RETRY_MS);
        assert.deepEqual(v.calls, []);
        assert.equal(v.placed.length, 1);
        assert.match(v.placed[0].body, /did not run it itself:\* a step of the release kept writing its PRM for 60 minutes/);
    });

    test('DAS-7: a synced event is placed, not taken again, not merged', async () => {
        const w = syncWorld();
        const data = { event: 'dependency_update', todo: 'core/dep1', category: 'release-master', release: 'tom_uam@1.2.0', prm: 'p', quest: 'uam', run: LANE, role: 'release_master', todos: [], synced: 'judgement' };
        assert.equal(w.sync.take(LANE, { kind: 'event', from: 'extension', data }), false);
        assert.equal(w.sync.take(LANE, { kind: 'event', from: 'extension', data: { kind: 'lease-stale' } }), false, 'other events are placed as before');
        const waiting = { meta: { kind: 'event', from: 'extension', data: { ...data, synced: undefined, todos: [{ todo: 'core/dep2', entry: 'DEP-4', change: 'x' }] } } as AgentMessageMeta, body: 'b' };
        assert.equal(mergeDependencyUpdate(waiting, { meta: { kind: 'event', from: 'extension', data } as AgentMessageMeta, body: 'c' }), undefined, 'a synced event is never merged');
        // The owner's window: its delivery hands the update to the automatic run instead of placing it.
        const enqueued: string[] = [];
        const delivery = new AgentMessageDelivery({
            store: { exchanges: () => [], open: () => { throw new Error('no exchange'); }, delivered: () => undefined, close: () => undefined } as never,
            windowQuest: () => 'uam', questWindowOpen: () => true,
            queue: { waitingItem: () => undefined, runningTaker: () => undefined, messageWaiting: () => false, messageRunning: () => false, enqueue: async (run) => { enqueued.push(run); return 'i1'; }, waitingMessages: () => [], replaceReminder: () => false },
            toInbox: () => undefined, supervisorsHere: () => [], reminderMinutes: () => 0, now: () => new Date(),
            takeEvent: (run, _body, meta) => w.sync.take(run, meta),
        });
        const update = { ...data, synced: undefined, todos: [{ todo: 'core/dep1', entry: 'DEP-3', change: 'status a → b' }] };
        assert.deepEqual(await delivery.placeEvent(LANE, 'text', { kind: 'event', from: 'extension', data: update, release: 'tom_uam@1.2.0' }), { delivered: 'taken' });
        assert.deepEqual(enqueued, [], 'not queued for the release master');
        assert.deepEqual(w.sync.waiting(), ['tom_uam@1.2.0']);
    });
});
