/**
 * When and on what the queue takes leases (collab_execution 06_cex5, utils/leasePolicy.ts). Pure.
 *
 *   LPOL-1 the switch at its levels: a process's setting, the run's (inherit passes), the quest's, the workspace's, off
 *   LPOL-2 the action, mode by mode and switch by switch
 *   LPOL-3 a todo's needs: packages and resources together; an unknown package reported; `resources: []` claims
 *          nothing; else the group's, the quest's defaults; a todo of a release (02b_rcy5): its product's repositories
 *          plus its own, a product without projects the quest's defaults, noted
 *   LPOL-4 what a member adds to its group's leases; the waiting text
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { addedResources, leaseAction, resolveLeaseSwitch, todoLeaseNeeds, waitingText, type LeaseNeedsLookup } from '../leasePolicy';
import { resourcesOverlap, type LeaseConflict } from '../leaseTable';

const R = 'git://github.com/o/app';
const lookup = (extra: Partial<LeaseNeedsLookup> = {}): LeaseNeedsLookup => ({
    packageResources: (name) => (name === 'ghost' ? { unknown: true } : name === 'twin' ? { resources: [`${R}#a/twin/`, `${R}#b/twin/`] } : { resources: [`${R}#pkgs/${name}/`] }),
    defaultResources: () => [`${R}#docs/`],
    ...extra,
});

describe('the lease policy', () => {
    test('LPOL-1: the switch at its levels', () => {
        assert.deepEqual(resolveLeaseSwitch({}), { on: false, source: 'default' });
        assert.deepEqual(resolveLeaseSwitch({ workspace: true }), { on: true, source: 'workspace' });
        assert.deepEqual(resolveLeaseSwitch({ quest: false, workspace: true }), { on: false, source: 'quest' });
        assert.deepEqual(resolveLeaseSwitch({ run: 'inherit', quest: true }), { on: true, source: 'quest' }, 'inherit passes');
        assert.deepEqual(resolveLeaseSwitch({ run: 'on', quest: false }), { on: true, source: 'run' });
        assert.deepEqual(resolveLeaseSwitch({ process: 'off', run: 'on', quest: true }), { on: false, source: 'process' });
        assert.deepEqual(resolveLeaseSwitch({ process: 'maybe', run: 'off' }), { on: false, source: 'run' }, 'no switch value: ignored');
    });

    test('LPOL-2: the action by mode and switch', () => {
        const table: Array<[string, boolean, string]> = [
            ['main', true, 'claim'], ['main', false, 'check'],
            ['releasebranch-strict', true, 'claim'], ['releasebranch-strict', false, 'claim'],
            ['releasebranch-free', true, 'none'], ['releasebranch-free', false, 'none'],
        ];
        for (const [mode, on, action] of table) { assert.equal(leaseAction(mode, on), action, `${mode} / ${on}`); }
    });

    test('LPOL-3: a todo\'s needs', () => {
        assert.deepEqual(todoLeaseNeeds({ packages: ['core', 'ghost'], resources: [`${R}#tools/x.sh`] }, lookup()),
            { resources: [`${R}#pkgs/core/`, `${R}#tools/x.sh`], source: 'todo', unknownPackages: ['ghost'] }, 'packages and resources together');
        assert.deepEqual(todoLeaseNeeds({ packages: ['twin'] }, lookup()).resources, [`${R}#a/twin/`, `${R}#b/twin/`], 'an ambiguous name: every candidate');
        assert.deepEqual(todoLeaseNeeds({ packages: [], resources: [] }, lookup()), { resources: [], source: 'none', unknownPackages: [] }, '[] claims nothing on purpose');
        assert.deepEqual(todoLeaseNeeds({ packages: [] }, lookup({ groupOf: () => ({ packages: ['ui'] }) })), { resources: [`${R}#pkgs/ui/`], source: 'group', unknownPackages: [] });
        assert.deepEqual(todoLeaseNeeds({ packages: [] }, lookup({ groupOf: () => ({ packages: [] }), releaseRepositories: () => [R, R] })), { resources: [R], source: 'release', unknownPackages: [] }, 'a group naming nothing passes to the release');
        assert.deepEqual(todoLeaseNeeds({ packages: [] }, lookup({ releaseRepositories: () => [] })), { resources: [`${R}#docs/`], source: 'quest', unknownPackages: [], productWithoutProjects: true }, 'a product without projects: the quest\'s defaults, noted');
        assert.deepEqual(todoLeaseNeeds({ packages: ['core'], resources: ['named://pub.dev/core'] }, lookup({ releaseRepositories: () => ['git://github.com/o/lib'] })),
            { resources: ['git://github.com/o/lib', `${R}#pkgs/core/`, 'named://pub.dev/core'], source: 'release', unknownPackages: [] }, 'a release todo: its product\'s repositories plus its own');
        assert.deepEqual(todoLeaseNeeds({ packages: [], resources: [] }, lookup({ releaseRepositories: () => ['git://github.com/o/lib'], defaultResources: () => [R] })).resources, ['git://github.com/o/lib'], 'in a release the quest\'s defaults are not taken');
        assert.deepEqual(todoLeaseNeeds({ packages: [] }, lookup({ defaultResources: () => [] })).source, 'none');
    });

    test('LPOL-4: what a member adds; the waiting text', () => {
        assert.deepEqual(addedResources([`${R}#pkgs/core/x.dart`, `${R}#tools/`, `${R}#pkgs/`], [`${R}#pkgs/`], resourcesOverlap), [`${R}#tools/`], 'covered by the group, or the same');
        const lease = { id: 'l-1', resources: [`${R}#pkgs/`], purpose: 'work' as const, holder: { machine: 'bomber', window: 'w', quest: 'q2', run: 'r9', item: 'i', todo: 't7' }, claimedAt: '2026-12-10T12:00:00Z', renewedAt: '2026-12-10T12:00:00Z' };
        const conflicts: LeaseConflict[] = [
            { resource: `${R}#pkgs/core/`, held: `${R}#pkgs/`, lease, stale: false },
            { resource: `${R}#pkgs/core/`, held: `${R}#pkgs/`, lease, stale: false },
            { resource: `${R}#pkgs/ui/`, held: `${R}#pkgs/`, lease: { ...lease, id: 'l-2', holder: { ...lease.holder, todo: null, group: 'g4' } }, stale: true },
        ];
        assert.equal(waitingText(conflicts), `waiting for leases: ${R}#pkgs/core/ held by q2/r9/t7 on bomber since 2026-12-10T12:00:00Z; ${R}#pkgs/ui/ held by q2/r9/g4 on bomber since 2026-12-10T12:00:00Z (stale)`);
    });
});
