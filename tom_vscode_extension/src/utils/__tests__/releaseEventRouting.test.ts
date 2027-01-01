/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Routing a todo's events to the `release_master` of its release (release_cycles 02b_rcy6;
 * utils/releaseEventRouting.ts, services/todoEventRunner.ts, services/agentMessageDelivery.ts).
 *
 *   RER-1 each membership route: the change item, a release todo's own release, nested groups through a pointer (in
 *         another quest), a generated dependency todo's `source`; a todo in two releases (two release todos'
 *         pointers to one record) belongs to both
 *   RER-2 the targets: the release's lane in the quest owning the product while its process runs — the release master;
 *         a completed release run falls back to that quest's quest master; no release: the quest master of the
 *         quest written; a todo in two releases gets one event per release
 *   RER-3 the delivery: an event item for each target, carrying its release; a target whose quest has no window here
 *         goes to that quest's inbox with the run named; two events of one release for one run are one item (a burst,
 *         services/agentMessageDelivery.ts; the queue's join rule besides)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as YAML from 'yaml';

import { memoryTodoSource, TodoResolver } from '../todoResolver';
import {
    releaseOfChangeItem, releaseOfDependencySource, releasesOfTodo, resolverRoutingIndex, routeEvent, type RouteTarget,
} from '../releaseEventRouting';
import { raiseTodoEvents, setTodoEventPorts } from '../../services/todoEventRunner';
import { AgentMessageDelivery, type AgentMessageDeliveryPorts } from '../../services/agentMessageDelivery';
import { combineEvents, eventItemToJoin, type AgentMessageMeta } from '../agentMessages';

type Rec = Record<string, unknown>;

const RUNNING = { levels: [{ process: 'release', phase: 'p1', step: 's1' }] };
const DONE = { levels: [{ process: 'release', completed: true }] };

function files(): Record<string, Rec[]> {
    return {
        uam: [
            { id: 'rel120', status: 'group', group_kind: 'release', release: 'tom_uam@1.2.0', comprised_of: ['g1', 'pa'], processes: [{ process: 'release', run: 'rel-tom_uam-1_2_0', position: RUNNING }] },
            { id: 'g1', status: 'group', comprised_of: ['g2'] },
            { id: 'g2', status: 'group', comprised_of: ['p1'] },
            { id: 'p1', ref: 'core/deep' },
            { id: 'pa', ref: 'core/shared' },
            { id: 'ci', status: 'not-started', change_item: 'tom_uam@1.2.0#CHI-ITEM-4' },
            { id: 'dep', status: 'not-started', source: 'tomspecs:tom_uam/tom_specs/releases/1.2.0/tom_uam.prm.tomspecs.yaml#DEP-2' },
            { id: 'loose', status: 'not-started' },
        ],
        core: [
            { id: 'deep', status: 'not-started' },
            { id: 'shared', status: 'not-started' },
        ],
        web: [
            { id: 'rel200', status: 'group', group_kind: 'release', release: 'web@2.0.0', comprised_of: ['pb'], processes: [{ process: 'release', run: 'rel-web-2_0_0', position: DONE }] },
            { id: 'pb', ref: 'core/shared' },
        ],
    };
}

const OWNERS: Record<string, string> = { tom_uam: 'uam', web: 'web' };

function index(todos: Record<string, Rec[]> = files()): ReturnType<typeof resolverRoutingIndex> {
    const texts = Object.fromEntries(Object.entries(todos).map(([q, list]) => [q, { [`todos.${q}.todo.yaml`]: YAML.stringify({ todos: list }) }]));
    return resolverRoutingIndex(new TodoResolver(memoryTodoSource(texts)), Object.keys(todos), (p) => OWNERS[p]);
}

describe('routing events to the release master', () => {
    test('RER-1: the releases of a todo', () => {
        assert.equal(releaseOfChangeItem('tom_uam@1.2.0#CHI-ITEM-4'), 'tom_uam@1.2.0');
        assert.equal(releaseOfChangeItem('tom_uam@1.2#CHI-ITEM-4'), undefined, 'a version is x.y.z');
        assert.equal(releaseOfChangeItem('tom_uam@1.1.0#CHI-ITEM-12'), 'tom_uam@1.1.0', 'the PRM item id (todo schema 1.1)');
        assert.equal(releaseOfChangeItem('tom_uam@1.1.0#3'), undefined, 'a bare number names no item');
        assert.equal(releaseOfDependencySource('tomspecs:a/b/releases/1.2.0/tom_uam.prm.tomspecs.yaml#DEP-2'), 'tom_uam@1.2.0');
        assert.equal(releaseOfDependencySource('tomspecs:a/b/tom_uam.prm.tomspecs.yaml#DEP-2'), undefined);
        const idx = index();
        assert.deepEqual(releasesOfTodo('uam', 'ci', idx), ['tom_uam@1.2.0'], 'the change item');
        assert.deepEqual(releasesOfTodo('uam', 'rel120', idx), ['tom_uam@1.2.0'], 'a release todo: its own');
        assert.deepEqual(releasesOfTodo('core', 'deep', idx), ['tom_uam@1.2.0'], 'up two groups and a pointer, from another quest');
        assert.deepEqual(releasesOfTodo('uam', 'p1', idx), ['tom_uam@1.2.0'], 'asked through the pointer: its record');
        assert.deepEqual(releasesOfTodo('uam', 'dep', idx), ['tom_uam@1.2.0'], 'the dependency source');
        assert.deepEqual(releasesOfTodo('core', 'shared', idx), ['tom_uam@1.2.0', 'web@2.0.0'], 'two release todos hold it: both, once each');
        assert.deepEqual(releasesOfTodo('uam', 'loose', idx), []);
        assert.deepEqual(releasesOfTodo('uam', 'nope', idx), []);
    });

    test('RER-2: the targets', () => {
        const idx = index();
        const rm = (quest: string, run: string, release: string): RouteTarget => ({ quest, run, role: 'release_master', category: 'release-master', release });
        const qm = (quest: string, release?: string): RouteTarget => ({ quest, run: 'quest-master', role: 'quest_master', category: 'quest-master', ...(release ? { release } : {}) });
        assert.deepEqual(routeEvent('core', 'deep', idx), [rm('uam', 'rel-tom_uam-1_2_0', 'tom_uam@1.2.0')], 'the release lane in the owner\'s quest');
        assert.deepEqual(routeEvent('core', 'shared', idx), [rm('uam', 'rel-tom_uam-1_2_0', 'tom_uam@1.2.0'), qm('web', 'web@2.0.0')],
            'two releases: one event each; the completed release run falls back to its quest master');
        assert.deepEqual(routeEvent('uam', 'loose', idx), [qm('uam')], 'no release: the quest master of the quest written');
        const noRun = files();
        noRun.uam[0] = { ...noRun.uam[0], processes: [] };
        assert.deepEqual(routeEvent('uam', 'ci', index(noRun)), [qm('uam', 'tom_uam@1.2.0')], 'no release run at all: the quest master');
        assert.deepEqual(routeEvent('uam', 'ci', idx, { open: () => false }), [qm('uam', 'tom_uam@1.2.0')], 'the runs port decides');
    });

    test('RER-3: the delivery', async () => {
        type Item = { id: string; run: string; status: string; body: string; agentMessage: AgentMessageMeta };
        const items: Item[] = [];
        const inbox: Array<{ quest: string; run: string; release?: string }> = [];
        const deliveryPorts = {
            store: { exchanges: () => [], open: () => { throw new Error('an event opens no exchange'); }, delivered: () => undefined, close: () => undefined },
            windowQuest: () => 'uam',
            questWindowOpen: (q: string) => q === 'uam',
            queue: {
                waitingItem: () => undefined, runningTaker: () => undefined, messageWaiting: () => false, messageRunning: () => false,
                // As the queue does: an event of a release joins the event item of that release still waiting in the run.
                enqueue: async (run: string, body: string, meta: AgentMessageMeta) => {
                    const waiting = eventItemToJoin(items, run, meta.release);
                    if (waiting) {
                        const joined = combineEvents({ meta: waiting.agentMessage, body: waiting.body }, { meta, body });
                        waiting.agentMessage = joined.meta; waiting.body = joined.body;
                        return waiting.id;
                    }
                    const id = `i${items.length + 1}`;
                    items.push({ id, run, status: 'pending', body, agentMessage: meta });
                    return id;
                },
                waitingMessages: () => [], replaceReminder: () => false,
            },
            toInbox: (quest: string, run: string, _body: string, meta: AgentMessageMeta) => { inbox.push({ quest, run, release: meta.release }); },
            supervisorsHere: () => [], reminderMinutes: () => 0, now: () => new Date(),
        } as unknown as AgentMessageDeliveryPorts;
        const delivery = new AgentMessageDelivery(deliveryPorts);
        const idx = index();
        const pending: Array<Promise<unknown>> = [];
        setTodoEventPorts({
            currentRun: () => 'default', unblock: () => undefined, send: () => undefined, log: () => undefined,
            route: (q, id) => routeEvent(q, id, idx),
            sendEvent: (t, text, data) => { const p = delivery.sendEvent({ quest: t.quest, run: t.run }, text, { data, ...(t.release ? { release: t.release } : {}) }); pending.push(p); return p.then(() => undefined); },
        });
        try {
            const todo = { id: 'shared', title: 'Shared part', status: 'in-progress' };
            raiseTodoEvents('core', todo, { ...todo, status: 'failed' });
            const deep = { id: 'deep', status: 'in-progress' };
            raiseTodoEvents('core', deep, { ...deep, status: 'failed' });
            await Promise.all(pending);
            await delivery.flushEvents(); // the burst's end (relevt1)
            assert.equal(items.length, 1, 'the two events of tom_uam@1.2.0 for its release run: one item');
            assert.deepEqual([items[0].run, items[0].agentMessage.release, items[0].agentMessage.events], ['rel-tom_uam-1_2_0', 'tom_uam@1.2.0', 2]);
            assert.match(items[0].body, /release master of tom_uam@1\.2\.0[\s\S]*core\/shared[\s\S]*---[\s\S]*core\/deep/);
            assert.deepEqual((items[0].agentMessage.data as Rec[]).map((d) => [d.todo, d.category]), [['core/shared', 'release-master'], ['core/deep', 'release-master']]);
            assert.deepEqual(inbox, [{ quest: 'web', run: 'quest-master', release: 'web@2.0.0' }], 'no window of web here: its inbox, the run named');
        } finally { setTodoEventPorts(undefined); }
    });
});
