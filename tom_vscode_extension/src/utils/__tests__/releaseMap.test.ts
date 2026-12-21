/**
 * The WORKSPACE RELEASE MAP's data and layout (release_cycles 10_rcy8; utils/releaseMap.ts, utils/releaseMapLayout.ts)
 * and the read tool `tomAi_getReleaseMap` (tools/release-map-tools.ts).
 *
 *   RMAP-1 the nodes: every release in work of every quest, external nodes for releases an edge names, quest nodes for a
 *          provider quest without a release and for a partner quest; planned releases only with includePlanned
 *   RMAP-2 the edges of each kind with their states and sources: a dependency to the provider's release (at risk by a
 *          deadline conflict), to a provider quest (agreed), refused; a synchronization point (agreed); a partner edge
 *          (open); an owed take-in from the other line
 *   RMAP-3 the deadline conflict (planned after the needed-by date) and the cycle (marked, broken at its latest edge)
 *   RMAP-4 the quest filter: only that quest's releases own edges, the others reached as external nodes
 *   RMAP-5 the layout: what a node needs stands left of it; rows by quest, product, version; a cycle broken at the
 *          edge of the highest rank, then the last given
 *   RMAP-6 the tool: its answer, without a release view, its registration (read-only, selectable, catalogued, documented)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { buildReleaseMap } from '../releaseMap.js';
import { findCycles, layoutReleaseMap } from '../releaseMapLayout.js';
import { getReleaseMapImpl, GET_RELEASE_MAP_TOOL } from '../../tools/release-map-tools.js';
import { withTiming } from '../../tools/__tests__/_timing.js';
import { AVAILABLE_LLM_TOOLS } from '../constants.js';
import { CATEGORY_MAP } from '../toolCategories.js';
import { scenario } from './_releaseMapFixture.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const byId = <T extends { id: string }>(list: T[]): Record<string, T> => Object.fromEntries(list.map((x) => [x.id, x]));

describe('the WORKSPACE RELEASE MAP (10_rcy8)', () => {
    test('RMAP-1: the nodes', () => {
        const m = buildReleaseMap(scenario());
        const n = byId(m.nodes);
        assert.deepEqual(Object.keys(n).sort(), ['app@1.3.1', 'app@1.5.0', 'core@2.4.0', 'quest:core', 'quest:uam']);
        assert.deepEqual([n['app@1.5.0'].kind, n['app@1.5.0'].quest, n['app@1.5.0'].light, n['app@1.5.0'].position, n['app@1.5.0'].plannedRelease], ['release', 'q', 'waiting', 'phase3 › review', '2027-04-01']);
        assert.deepEqual([n['app@1.3.1'].kind, n['app@1.3.1'].status], ['external', 'released'], 'the giving release of an owed take-in');
        assert.deepEqual([n['quest:uam'].kind, n['quest:uam'].label], ['quest', 'quest uam']);
        assert.deepEqual([m.quests, m.products], [['core', 'q'], ['app', 'core']]);
        const planned = buildReleaseMap(scenario(), { includePlanned: true });
        assert.equal(byId(planned.nodes)['app@1.6.0']?.kind, 'release', 'planned releases with includePlanned');
        assert.equal(n['app@1.6.0'], undefined, 'and not without');
    });

    test('RMAP-2: the edges and their states', () => {
        const e = byId(buildReleaseMap(scenario()).edges);
        assert.deepEqual(Object.keys(e).sort(), ['app@1.5.0#DEP-1', 'app@1.5.0#DEP-2', 'app@1.5.0#DEP-3', 'app@1.5.0#OWED-1', 'app@1.5.0#SYNPOI-SYNC-1', 'app@1.5.0#partner:core', 'core@2.4.0#DEP-1']);
        const dep1 = e['app@1.5.0#DEP-1'];
        assert.deepEqual([dep1.kind, dep1.from, dep1.to, dep1.state, dep1.label], ['dependency', 'app@1.5.0', 'core@2.4.0', 'atRisk', 'DEP-1 Export API']);
        assert.deepEqual(dep1.source, { release: 'app@1.5.0', quest: 'q', entry: 'DEP-1', prm: '/r/products/app/releases/1.5.0/app.prm.tomspecs.md' });
        assert.deepEqual([e['app@1.5.0#DEP-2'].to, e['app@1.5.0#DEP-2'].state], ['quest:uam', 'agreed'], 'no provider release: its quest');
        assert.equal(e['app@1.5.0#DEP-3'].state, 'refused');
        assert.deepEqual([e['app@1.5.0#SYNPOI-SYNC-1'].kind, e['app@1.5.0#SYNPOI-SYNC-1'].to, e['app@1.5.0#SYNPOI-SYNC-1'].state], ['syncPoint', 'core@2.4.0', 'agreed']);
        const partner = e['app@1.5.0#partner:core'];
        assert.deepEqual([partner.kind, partner.to, partner.state, partner.label, partner.source.todo], ['partner', 'quest:core', 'open', '1 todo in core', 'core/c1']);
        const owed = e['app@1.5.0#OWED-1'];
        assert.deepEqual([owed.kind, owed.from, owed.to, owed.label], ['owed', 'app@1.3.1', 'app@1.5.0', 'take-in OWED-1']);
    });

    test('RMAP-3: the deadline conflict and the cycle', () => {
        const m = buildReleaseMap(scenario());
        assert.deepEqual(m.deadlineConflicts, [{ edge: 'app@1.5.0#DEP-1', release: 'app@1.5.0', provider: 'core@2.4.0', neededBy: '2027-03-15', available: '2027-06-01' }]);
        assert.deepEqual(m.cycles, [['app@1.5.0', 'core@2.4.0']]);
        const e = byId(m.edges);
        assert.ok(e['app@1.5.0#DEP-1'].cycle && e['core@2.4.0#DEP-1'].cycle && e['app@1.5.0#DEP-3'].cycle, 'the cycle\'s edges marked');
        assert.equal(e['app@1.5.0#SYNPOI-SYNC-1'].cycle, undefined, 'a synchronization point orders nothing');
        const broken = m.edges.filter((x) => x.broken).map((x) => x.id);
        assert.deepEqual(broken, ['core@2.4.0#DEP-1'], 'broken at the latest needed-by date (2027-05-01)');
        const n = byId(m.nodes);
        assert.ok(n['app@1.5.0'].column > n['core@2.4.0'].column, 'with the cycle broken there, core stands left of app, which needs it');
        assert.ok(n['app@1.5.0'].column > n['app@1.3.1'].column, 'the giving line left of the receiving one');
    });

    test('RMAP-4: the quest filter', () => {
        const m = buildReleaseMap(scenario(), { quest: 'core' });
        assert.deepEqual(m.edges.map((e) => e.id), ['core@2.4.0#DEP-1']);
        assert.equal(byId(m.nodes)['app@1.5.0'].kind, 'external', 'another quest\'s release reached as an external node');
        assert.deepEqual(m.quests, ['core']);
    });

    test('RMAP-5: the layout', () => {
        const l = layoutReleaseMap(['a', 'b', 'c', 'd'], [{ id: 'ab', before: 'b', after: 'a' }, { id: 'bc', before: 'c', after: 'b' }, { id: 'dc', before: 'c', after: 'd' }], (id) => ({ a: '1', b: '2', c: '3', d: '0' } as Record<string, string>)[id]);
        assert.deepEqual(l.columns, [['c'], ['d', 'b'], ['a']], 'c first, then what needs it (rows by the order key), then a');
        assert.deepEqual(l.positions.a, { column: 2, row: 0 });
        assert.deepEqual([l.cycles, l.broken], [[], []]);
        const cyc = layoutReleaseMap(['x', 'y', 'z'], [{ id: 'xy', before: 'x', after: 'y', rank: '2027-01' }, { id: 'yz', before: 'y', after: 'z', rank: '2027-09' }, { id: 'zx', before: 'z', after: 'x', rank: '2027-03' }]);
        assert.deepEqual(cyc.cycles, [['x', 'y', 'z']]);
        assert.deepEqual(cyc.broken, ['yz'], 'the highest rank');
        assert.deepEqual(cyc.columns, [['z'], ['x'], ['y']]);
        const tie = layoutReleaseMap(['x', 'y'], [{ id: 'first', before: 'x', after: 'y' }, { id: 'last', before: 'y', after: 'x' }]);
        assert.deepEqual(tie.broken, ['last'], 'a tie: the last given');
        assert.deepEqual(findCycles(['s'], [{ id: 'ss', before: 's', after: 's' }]), [['s']], 'a node before itself');
    });

    test('RMAP-6: the tool', async () => {
        const answer = JSON.parse(await withTiming('tomAi_getReleaseMap:typical', async () => getReleaseMapImpl({ includePlanned: true }, () => scenario())));
        assert.equal(answer.ok, true);
        assert.ok(answer.nodes.some((n: Json) => n.id === 'app@1.6.0'));
        assert.equal(answer.deadlineConflicts.length, 1);
        assert.deepEqual(answer.cycles, [['app@1.5.0', 'core@2.4.0']]);
        assert.deepEqual(JSON.parse(getReleaseMapImpl({ quest: 'core' }, () => scenario())).quests, ['core']);
        assert.equal(JSON.parse(getReleaseMapImpl({}, () => undefined)).code, 'noReleaseView');
        assert.equal(GET_RELEASE_MAP_TOOL.readOnly, true);
        assert.ok(!('requiresApproval' in GET_RELEASE_MAP_TOOL) || !GET_RELEASE_MAP_TOOL.requiresApproval);
        assert.ok((AVAILABLE_LLM_TOOLS as readonly string[]).includes('tomAi_getReleaseMap'));
        assert.ok(Object.values(CATEGORY_MAP).some((list) => list.includes('tomAi_getReleaseMap')));
        const doc = fs.readFileSync(path.join(EXT, 'doc', 'llm_tools.md'), 'utf8');
        assert.match(doc, /\| `tomAi_getReleaseMap` \|/);
        assert.match(doc, /### `tomAi_getReleaseMap`/);
    });
});
