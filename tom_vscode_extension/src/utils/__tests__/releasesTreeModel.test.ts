/**
 * The RELEASES tree's rows (utils/releasesTreeModel.ts, release_cycles 10_rcy3) from a stubbed release view.
 *
 *   RTM-1 quest → product → in work / planned / released; the release label (version, kind, path, position), the
 *         light as its icon, the badges (owed replays, at risk); three released and a *show all* row, all once shown
 *   RTM-2 the marked rows: *window closed* on the quest, *not on this machine* (product and release, with the
 *         repository; no PRM menus), *not migrated* with Migrate, *product unknown*, "no products"
 *   RTM-3 the context values per row kind; the parent of each row; the row a selection is revealed at (a release
 *         beyond the first three asks for *show all*)
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
    RELEASE_TREE_CONTEXT, releaseTreeChildren, releaseTreeParent, releaseTreeRowOf, type ReleaseTreeRow,
} from '../releasesTreeModel.js';
import type { ReleaseViewAnswer } from '../releaseView.js';
import { stubAnswer } from './_releaseViewStub.js';

const NONE = { showAll: new Set<string>() };

const kids = (a: ReleaseViewAnswer, parent?: ReleaseTreeRow, state = NONE): ReleaseTreeRow[] => releaseTreeChildren(a, parent, state);
const find = (rows: ReleaseTreeRow[], id: string): ReleaseTreeRow => { const r = rows.find((x) => x.id === id); assert.ok(r, `${id} in ${rows.map((x) => x.id).join(', ')}`); return r!; };

describe('the RELEASES tree rows (10_rcy3)', () => {
    test('RTM-1: groups, labels, lights, badges, show all', () => {
        const a = stubAnswer();
        const roots = kids(a);
        assert.deepEqual(roots.map((r) => [r.id, r.description]), [['quest:core', 'window closed'], ['quest:orphan', 'product unknown'], ['quest:q', undefined]]);
        const products = kids(a, find(roots, 'quest:q'));
        assert.deepEqual(products.map((r) => r.id), ['product:app@q', 'product:away@q', 'product:old@q']);
        const groups = kids(a, find(products, 'product:app@q'));
        assert.deepEqual(groups.map((g) => [g.label, g.description]), [['in work', '1'], ['planned', '1'], ['released', '5']]);
        const [inWork] = kids(a, groups[0]);
        assert.equal(inWork.label, '1.5.0 · minor · short path · Phase 3 › review');
        assert.deepEqual(inWork.icon, { id: 'bell-dot', color: 'charts.orange' });
        assert.equal(inWork.description, '$(history) owes 2 replays · $(warning) at risk');
        assert.match(inWork.tooltip!, /at risk: dependency DEP-1: late/);
        assert.deepEqual(kids(a, groups[1])[0].icon, { id: 'watch', color: 'charts.yellow' });
        const released = kids(a, groups[2]);
        assert.deepEqual(released.map((r) => r.label), ['1.4.0 · minor', '1.3.0 · minor', '1.2.0 · minor', 'show all']);
        assert.equal(released[3].description, '2 more');
        assert.equal(kids(a, groups[2], { showAll: new Set(['app@q']) }).length, 5, 'show all lists the rest');
    });

    test('RTM-2: the marked rows', () => {
        const a = stubAnswer();
        const q = find(kids(a), 'quest:q');
        const away = find(kids(a, q), 'product:away@q');
        assert.equal(away.description, 'away · not on this machine (away_repo)');
        const [awayRelease] = kids(a, kids(a, away)[0]);
        assert.equal(awayRelease.description, 'not on this machine (away_repo)');
        assert.equal(awayRelease.contextValue, RELEASE_TREE_CONTEXT.releaseRemote, 'no PRM or folder to open');
        const old = find(kids(a, q), 'product:old@q');
        const rows = kids(a, old);
        assert.deepEqual(rows.map((r) => [r.kind, r.label, r.contextValue]), [['notMigrated', 'not migrated', RELEASE_TREE_CONTEXT.notMigrated]]);
        const orphan = find(kids(a), 'quest:orphan');
        assert.equal(orphan.expandable, false);
        assert.match(orphan.tooltip!, /relg \(ghost@1\.0\.0\)/);
        assert.deepEqual(kids({ stamp: 's', products: [], unknownProducts: [] }).map((r) => [r.kind, r.label]), [['empty', 'no products']]);
    });

    test('RTM-3: context values, parents, the selection\'s row', () => {
        const a = stubAnswer();
        const q = find(kids(a), 'quest:q');
        const app = find(kids(a, q), 'product:app@q');
        const group = kids(a, app)[0];
        const release = kids(a, group)[0];
        assert.deepEqual([q, app, group, release].map((r) => r.contextValue), [RELEASE_TREE_CONTEXT.quest, RELEASE_TREE_CONTEXT.product, RELEASE_TREE_CONTEXT.group, RELEASE_TREE_CONTEXT.release]);
        assert.equal(releaseTreeParent(a, release, NONE)?.id, group.id);
        assert.equal(releaseTreeParent(a, group, NONE)?.id, app.id);
        assert.equal(releaseTreeParent(a, app, NONE)?.id, q.id);
        assert.equal(releaseTreeParent(a, q, NONE), undefined);
        const sel = { product: { product: 'app', quest: 'q' } };
        assert.equal(releaseTreeRowOf(a, sel, NONE)?.row.id, 'product:app@q');
        assert.equal(releaseTreeRowOf(a, { ...sel, release: { version: '1.5.0' } }, NONE)?.row.id, 'release:app@q:1.5.0');
        assert.deepEqual(releaseTreeRowOf(a, { ...sel, release: { version: '1.0.0' } }, NONE), { row: releaseTreeRowOf(a, { ...sel, release: { version: '1.0.0' } }, NONE)!.row, showAll: 'app@q' });
        assert.equal(releaseTreeRowOf(a, { product: { product: 'gone', quest: 'q' } }, NONE), undefined);
    });
});
