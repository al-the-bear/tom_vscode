/**
 * The fixture of RESOURCE LEASES, BRANCHES and BRANCH LOG: lease tables of two repositories (one unreadable) and the
 * root's with a release lease; this window's own lease of a failed process item; a stale lease of another machine;
 * a waiting item; the resource log; release branches of two releases, a branch of another kind and the BRANCH LOG.
 */

import type { Lease } from '../leaseTable';
import type { BranchLogEntryLike, ListedBranchLike } from '../branchesView';
import type { LeaseTableRead, ResourceLeasesInput } from '../resourceLeasesView';

export const NOW = new Date('2026-12-17T10:00:00Z');
export const KEY = (name: string): string => `git://github.com/al/${name}`;

const lease = (id: string, resources: string[], holder: Partial<Lease['holder']>, renewedAt: string, purpose: Lease['purpose'] = 'work'): Lease => ({
    id, resources, purpose, claimedAt: '2026-12-17T08:00:00Z', renewedAt,
    holder: { machine: 'mbp', window: 'w1', quest: 'q', run: 'dev', item: null, todo: null, group: null, feature: null, ...holder },
});

export function leaseTables(): LeaseTableRead[] {
    return [
        { ok: true, repository: KEY('app'), table: { format: 1, leases: [
            lease('L1', [`${KEY('app')}@release/1.5.0#lib/`], { item: 'item1', todo: 'g1', group: 'grp' }, '2026-12-17T09:55:00Z'),
            lease('L2', [`${KEY('app')}#doc/`], { machine: 'bomber', window: 'w9', quest: 'core', run: 'work', todo: 'c1' }, '2026-12-17T09:00:00Z'),
            lease('L3', [KEY('app')], { machine: 'bomber', window: 'w9', quest: 'core', run: 'merge' }, '2026-12-17T09:50:00Z', 'merge'),
        ] } },
        { ok: false, repository: KEY('lib'), code: 'unreadable', error: 'the lease table is unreadable (unknown format 9): no claim writes over it; reset it to go on' },
        { ok: true, repository: KEY('root'), table: { format: 1, leases: [
            lease('R1', ['named://release/app@1.x'], { machine: 'bomber', window: 'w9', run: 'rel-app-1_5_0', todo: 'rel150' }, '2026-12-17T09:58:00Z'),
        ] } },
    ];
}

export function leasesInput(): Omit<ResourceLeasesInput, 'logFilter'> {
    return {
        tables: leaseTables(),
        pathOf: (k) => ({ [KEY('app')]: 'app', [KEY('lib')]: 'lib', [KEY('root')]: '.' } as Record<string, string>)[k],
        now: NOW,
        self: { machine: 'mbp', window: 'w1' },
        item: (id) => (id === 'item1' ? { title: 'Run the release', status: 'error', releaseTodo: 'rel150', mode: { mode: 'releasebranch-strict', source: 'release-todo', from: 'rel150' }, action: 'claim' } : undefined),
        waiting: [{ id: 'item2', title: 'Do c2', quest: 'q', run: 'docs', since: '2026-12-17T09:40:00Z', attempt: 3, text: `waiting for ${KEY('app')}#doc/ (held by core/work/c1)` }],
        log: [
            { at: '2026-12-17T08:00:00Z', kind: 'claim', repository: KEY('app'), resources: [`${KEY('app')}@release/1.5.0#lib/`], holder: 'q/dev/g1', quest: 'q', run: 'dev', detail: 'work' },
            { at: '2026-12-17T09:40:00Z', kind: 'wait-start', repository: KEY('app'), holder: 'q/docs/c2', quest: 'q', run: 'docs' },
            { at: '2026-12-16T07:00:00Z', kind: 'git-error', repository: KEY('lib'), detail: 'unreadable: unknown format 9' },
            { at: '2026-12-10T07:00:00Z', kind: 'claim', repository: KEY('old'), quest: 'core' },
        ],
        refusing: [KEY('strict')],
    };
}

const review = (passed: boolean, checked = true, reason?: string): ListedBranchLike['review'] => ({ passed, checked, ...(reason ? { reason } : {}) });

export function branches(): ListedBranchLike[] {
    return [
        { repository: 'tools', branch: 'todo/t9', kind: 'todo', worktree: 'tools@todo-t9', into: 'main', state: 'active', ahead: 1, behind: 0, dirty: false, review: review(true, false) },
        { repository: 'lib', branch: 'release/1.5.0', kind: 'release', release: 'app@1.5.0', worktree: 'lib@release-1.5.0', into: 'main', state: 'merged', ahead: 0, behind: 0, dirty: false, lastCommit: 'abc1234 the release', review: review(true, true, 'review off (g1: no_review, set on the run)') },
        { repository: 'app', branch: 'release/1.5.0', kind: 'release', release: 'app@1.5.0', worktree: 'app@release-1.5.0', into: 'main', state: 'active', ahead: 3, behind: 1, dirty: true, lastCommit: 'def5678 work', review: review(false, true, 'the review of g1 has no verdict yet') },
        { repository: 'app', branch: 'release/1.4.1', kind: 'release', release: 'app@1.4.1', worktree: 'app@release-1.4.1', into: 'line-1.4', state: 'worktree-missing', review: review(true) },
    ];
}

export function branchLog(): BranchLogEntryLike[] {
    return [
        { at: '2026-12-17T07:00:00Z', action: 'create', repository: 'app', branch: 'release/1.5.0', release: 'app@1.5.0', run: 'rel-app-1_5_0', who: 'queue' },
        { at: '2026-12-17T08:00:00Z', action: 'refuse', repository: 'app', branch: 'release/1.5.0', release: 'app@1.5.0', run: 'rel-app-1_5_0', who: 'agent', detail: 'reviewNotPassed: The merge of release/1.5.0 waits for a passed review' },
        { at: '2026-12-17T08:30:00Z', action: 'merge', repository: 'lib', branch: 'release/1.5.0', release: 'app@1.5.0', run: 'rel-app-1_5_0', who: 'agent', sha: 'abc1234def567890', detail: 'merged into main; review off (g1: no_review, set on the run)' },
        { at: '2026-12-17T08:31:00Z', action: 'fast-forward-failed', repository: 'lib', branch: 'main', run: 'rel-app-1_5_0', who: 'agent', detail: 'it has uncommitted changes' },
        { at: '2026-12-17T09:00:00Z', action: 'create', repository: 'tools', branch: 'todo/t9', run: 'dev', who: 'queue' },
    ];
}
