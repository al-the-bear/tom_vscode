/**
 * The RELEASE EXPLORER's sections taken over from the plan's FEATURE EXPLORER (utils/releaseExplorerExtras.ts,
 * collab_execution 10_cex6), on the fixture `_releaseExplorerExtrasFixture.ts`.
 *
 *   REX-1 the header extras: the ways, the review setting, the one-line state, the next heartbeat (the quest keeper's
 *         daily times; none without them)
 *   REX-2 where each quest stands (a process item's position, a manual lane's "item i of n", another quest "in its
 *         own window") and what ends each column (Notify sent / not, hold waiting, released, inconsistent)
 *   REX-3 the dependency graph: an edge across quests dashed and labelled, one into the same or a later phase red;
 *         one box per phase in the Mermaid source
 *   REX-4 resources: per resource its uses with their source, its lease, overlaps inside one phase
 *   REX-5 activity newest first with its filter values; needs attention with each entry's actions
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { activity, attention, dependencyGraph, headerExtras, nextHeartbeat, repositoriesOf, resourceRows, standing } from '../releaseExplorerExtras';
import { resourcesOverlap } from '../leaseTable';
import { extrasInput, releaseState } from './_releaseExplorerExtrasFixture';

describe('the RELEASE EXPLORER\'s FEATURE EXPLORER sections (10_cex6)', () => {
    test('REX-1: the header extras', () => {
        const x = extrasInput();
        const h = headerExtras(x.state, x.review, x.timers, new Date(x.now));
        assert.deepEqual(h, {
            ways: [{ phaseTodo: 'ph2', phase: 'phase2', way: 'manual' }, { phaseTodo: 'ph3', phase: 'phase3', way: 'process tom_specs_phase' }],
            review: 'review: on, from the release todo',
            state: 'Phase 2 of 2 running · 1 of 3 groups done',
            nextHeartbeat: '2026-12-17T09:00:00.000Z',
        });
        assert.equal(headerExtras(undefined, undefined, {}, new Date(x.now)).state, 'no release phase todos · 0 of 0 groups done');
        assert.equal(headerExtras(undefined, undefined, {}, new Date(x.now)).nextHeartbeat, undefined, 'no heartbeat times: no next heartbeat');
        // The next of the quest keeper's daily times.
        const now = new Date(2026, 11, 17, 8, 30);
        assert.equal(nextHeartbeat({ heartbeatTimes: ['09:00'] }, now), new Date(2026, 11, 17, 9, 0).toISOString());
        assert.equal(nextHeartbeat({ heartbeatTimes: ['08:00'] }, now), new Date(2026, 11, 18, 8, 0).toISOString(), 'a time passed today: tomorrow');
        assert.equal(nextHeartbeat({}, now), undefined);
        assert.deepEqual(repositoriesOf(['git://github.com/me/app#lib/', 'git://github.com/me/app@release/1.0.0', 'git-release://github.com/me/bin/releases/v1', 'named://release/app@1.x']), ['app', 'bin']);
    });

    test('REX-2: where each quest stands; the columns\' ends', () => {
        const x = extrasInput();
        const s = standing(x.state, x.items, ['q', 'core'], 'q', x.notified);
        assert.deepEqual(s.byQuest, { q: 'process item sending at phase3/review', core: 'in its own window' });
        assert.deepEqual(s.columnEnd, { ph2: { text: 'Notify done-ph2 sent', done: true }, ph3: { text: 'hold: waits for core/c1', done: false } });
        // A manual lane: the first item not sent.
        const manual = releaseState();
        manual.phaseTodos[1].way = { way: 'manual' };
        delete manual.phaseTodos[1].hold;
        const lane = [{ id: 'a', run: 'rel-app-1_5_0', status: 'sent' }, { id: 'b', run: 'rel-app-1_5_0', status: 'pending' }, { id: 'c', run: 'rel-app-1_5_0', status: 'pending' }];
        const m = standing(manual, lane, ['q'], 'q', []);
        assert.equal(m.byQuest.q, 'item 2 of 3');
        assert.deepEqual(m.columnEnd.ph3, { text: 'Notify done-ph3 not sent yet', done: false });
        const inconsistent = releaseState();
        inconsistent.phaseTodos[1].hold = { verdict: 'inconsistent', reason: 'a member in two phases' };
        assert.deepEqual(standing(inconsistent, [], ['q'], 'q', []).columnEnd.ph3, { text: 'hold inconsistent: a member in two phases', done: false });
        const released = releaseState();
        released.phaseTodos[1].status = 'completed';
        delete released.phaseTodos[1].hold;
        assert.deepEqual(standing(released, [], ['q'], 'q', []).columnEnd.ph3, { text: 'hold released', done: true });
        assert.equal(standing(released, [], ['q'], 'q', []).byQuest.q, 'done');
    });

    test('REX-3: the dependency graph', () => {
        const members = [
            { ref: 'q/g1', title: 'g1', quest: 'q', phase: 0, phaseLabel: 'phase2' },
            { ref: 'q/m1', title: 'm1', quest: 'q', phase: 1, phaseLabel: 'phase3' },
            { ref: 'core/c1', title: 'c1', quest: 'core', phase: 1, phaseLabel: 'phase3' },
        ];
        const g = dependencyGraph(members, [...extrasInput().dependencies, { from: 'q/m1', to: 'q/g1' }, { from: 'q/x', to: 'q/g1' }]);
        assert.deepEqual(g.edges, [
            { from: 'q/m1', to: 'q/g1', cross: false, against: false },
            { from: 'q/m1', to: 'core/c1', cross: true, against: true },
            { from: 'q/g1', to: 'q/m1', cross: false, against: true },
        ], 'each edge once; unknown members left out');
        assert.match(g.mermaid, /^flowchart LR\n {2}subgraph p0\["phase2"\]\n {4}n_q_g1\["g1 · q"\]\n {2}end\n {2}subgraph p1\["phase3"\]/);
        assert.match(g.mermaid, /n_q_g1 --> n_q_m1\n {2}n_core_c1 -\. core \.-> n_q_m1\n {2}n_q_m1 --> n_q_g1\n {2}linkStyle 1 stroke:#d33,stroke-width:2px\n {2}linkStyle 2 stroke:#d33/);
    });

    test('REX-4: resources', () => {
        const x = extrasInput();
        const rows = resourceRows(x.resources, (r) => x.leases[r], resourcesOverlap);
        assert.deepEqual(rows.map((r) => [r.resource, r.uses.map((u) => `${u.phaseLabel}:${u.title}:${u.source}`), r.lease ?? null, r.overlap]), [
            ['git://github.com/me/app#lib/', ['phase3:m1:release'], 'q/rel-app-1_5_0/t2', true],
            ['git://github.com/me/app#lib/a.dart', ['phase3:c1:todo'], null, true],
            ['git://github.com/me/web', ['phase2:g1:quest'], null, false],
        ]);
    });

    test('REX-5: activity; needs attention', () => {
        const x = extrasInput();
        const a = activity(x.activity);
        assert.deepEqual(a.entries.map((e) => e.kind), ['todo', 'notify', 'branch'], 'newest first');
        assert.deepEqual([a.kinds, a.quests, a.groups], [['branch', 'notify', 'todo'], ['q'], ['q/m1']]);
        const list = attention({ state: x.state, items: x.items, reviewLimits: x.reviewLimits, conflicts: x.conflicts, staleLeases: x.staleLeases, asks: x.asks });
        assert.deepEqual(list.map((e) => [e.kind, e.actions.map((act) => `${act.type}${act.data?.id ? `:${act.data.id}` : ''}`)]), [
            ['failed item', ['retryItem:gi7', 'cancelGroup:gi7', 'abort']],
            ['waiting for leases', ['proceedLeases:gi8']],
            ['review failed three times', []],
            ['merge conflict', []],
            ['stale lease', ['openLeases']],
            ['hand change', ['openTodos']],
            ['open ask', ['openAsk:ask1']],
        ], 'q/m1 failed with its item: listed once, by the item');
        assert.equal(list[0].text, 'GROUP m1 failed: overloaded');
        const noItem = attention({ state: x.state, items: [], reviewLimits: [], conflicts: [], staleLeases: [], asks: [] });
        assert.deepEqual(noItem.map((e) => e.kind), ['failed', 'hand change'], 'a failure without its item in this window');
    });
});
