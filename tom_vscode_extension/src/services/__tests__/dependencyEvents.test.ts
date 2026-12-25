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
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { mergeDependencyUpdate, parseDependencySource, queueDependencyUpdate, type DependencyUpdateData } from '../dependencyEvents';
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
