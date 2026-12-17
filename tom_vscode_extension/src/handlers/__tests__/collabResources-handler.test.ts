/**
 * The logic of RESOURCE LEASES (handlers/resourceLeases-handler.ts) and of BRANCHES and BRANCH LOG
 * (handlers/branches-handler.ts), the stores stubbed with the fixture `_collabResourcesFixture.ts`.
 *
 *   CRH-1 RESOURCE LEASES loads the tables on ready (drawn loading, then loaded); a redraw does not fetch; the filter
 *   CRH-2 Clean up and Free are confirmed naming the holder (Free warns its run may still work), declined writes
 *         nothing; Release passes the lease's holder; Reset… is confirmed; Proceed anyway; each reloads
 *   CRH-3 BRANCHES: Open, Reveal, Diff; Remove… confirmed, a kept branch said why; an unknown branch refused; a
 *         release branch's release in the RELEASE EXPLORER
 *   CRH-4 BRANCH LOG: the filter kept across a refresh
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub();

import { ResourceLeasesView, type ResourceLeasesDeps } from '../resourceLeases-handler.js';
import { BranchLogView, BranchesView } from '../branches-handler.js';
import { KEY, branchLog, branches, leaseTables, leasesInput } from '../../utils/__tests__/_collabResourcesFixture.js';
import type { ResourceLeasesModel } from '../../utils/resourceLeasesView.js';
import type { BranchLogModel, BranchesModel } from '../../utils/branchesView.js';

function leases(o: { confirm?: boolean; waits?: boolean } = {}) {
    const calls: string[] = [];
    const posted: Array<{ view: ResourceLeasesModel; loading?: boolean }> = [];
    const { tables: _t, ...context } = leasesInput();
    const deps: ResourceLeasesDeps = {
        keys: () => [KEY('app'), KEY('lib'), KEY('root')],
        read: async (key) => { calls.push(`read ${key}`); return leaseTables().find((t) => t.repository === key)!; },
        context: () => context,
        post: (m) => posted.push(m),
        confirm: async (text, action) => { calls.push(`confirm ${action}: ${text}`); return o.confirm ?? true; },
        free: async (key, id) => { calls.push(`free ${key} ${id}`); return { ok: true }; },
        release: async (key, lease) => { calls.push(`release ${key} ${lease.id} ${lease.holder.item}`); return { ok: true }; },
        reset: async (key) => { calls.push(`reset ${key}`); return { ok: false, error: 'the table changed meanwhile: read it again' }; },
        proceedAnyway: (id) => { calls.push(`proceed ${id}`); return o.waits ?? true; },
        showError: (t) => { calls.push(`error ${t}`); },
    };
    return { view: new ResourceLeasesView(deps), calls, posted };
}

describe('RESOURCE LEASES, BRANCHES, BRANCH LOG logic', () => {
    test('CRH-1: loading', async () => {
        const { view, calls, posted } = leases();
        await view.handle({ type: 'ready' });
        assert.deepEqual(calls, [`read ${KEY('app')}`, `read ${KEY('lib')}`, `read ${KEY('root')}`]);
        assert.deepEqual(posted.map((p) => [!!p.loading, p.view.repositories.length]), [[true, 0], [false, 2]]);
        await view.handle({ type: 'ready' });
        view.redraw();
        assert.equal(calls.length, 3, 'a redraw draws from the tables read');
        await view.handle({ type: 'filter', repository: KEY('lib') });
        assert.deepEqual(posted.at(-1)!.view.log.map((e) => e.kind), ['git-error']);
        assert.equal(view.lastTables().length, 3);
    });

    test('CRH-2: the actions', async () => {
        const { view, calls } = leases();
        await view.handle({ type: 'ready' });
        calls.length = 0;
        await view.handle({ type: 'cleanUp', repository: KEY('app'), id: 'L2' });
        await view.handle({ type: 'free', repository: KEY('app'), id: 'L3' });
        await view.handle({ type: 'release', repository: KEY('app'), id: 'L1' });
        await view.handle({ type: 'reset', repository: KEY('lib') });
        await view.handle({ type: 'proceedAnyway', id: 'item2' });
        const acts = calls.filter((c) => !c.startsWith('read'));
        assert.match(acts[0], /^confirm Clean up: Free the stale lease of core\/work\/c1 on bomber \(renewed 2026-12-17T09:00:00Z\)\? Its resources: .*#doc\/\.$/);
        assert.match(acts[2], /^confirm Free: Free the lease of core\/merge on bomber .*It is not stale: its run may still be working/);
        assert.deepEqual(acts.filter((c) => !c.startsWith('confirm')), [
            `free ${KEY('app')} L2`, `free ${KEY('app')} L3`, `release ${KEY('app')} L1 item1`, `reset ${KEY('lib')}`, 'error the table changed meanwhile: read it again', 'proceed item2',
        ]);
        assert.match(acts.find((c) => c.startsWith('confirm Reset'))!, /Reset the unreadable lease table of lib\?/);
        assert.equal(calls.filter((c) => c.startsWith('read')).length, 12, 'each action reloads the three tables');
        const declined = leases({ confirm: false, waits: false });
        await declined.view.handle({ type: 'ready' });
        declined.calls.length = 0;
        await declined.view.handle({ type: 'free', repository: KEY('app'), id: 'L3' });
        await declined.view.handle({ type: 'free', repository: KEY('app'), id: 'gone' });
        await declined.view.handle({ type: 'proceedAnyway', id: 'item2' });
        assert.deepEqual(declined.calls.filter((c) => !c.startsWith('confirm')), ['error The lease is gone: refresh.', 'proceed item2', 'error item2 no longer waits for leases.']);
    });

    test('CRH-3: BRANCHES', async () => {
        const calls: string[] = [];
        const posted: BranchesModel[] = [];
        let kept = false;
        const view = new BranchesView({
            list: async () => branches(),
            log: branchLog,
            post: (m) => posted.push(m.view),
            open: async (b) => { calls.push(`open ${b.worktree}`); },
            reveal: async (b) => { calls.push(`reveal ${b.worktree}`); },
            diff: async (b) => { calls.push(`diff ${b.branch} ${b.into}`); },
            remove: async (b) => { calls.push(`remove ${b.repository} ${b.branch}`); return kept ? { removed: false, reason: 'the worktree has uncommitted changes' } : { removed: true }; },
            confirm: async (text) => { calls.push(`confirm ${text}`); return true; },
            showError: (t) => { calls.push(`error ${t}`); },
            openExplorer: async (release) => { calls.push(`explorer ${release}`); },
        });
        await view.handle({ type: 'ready' });
        assert.deepEqual(posted[0].releases.map((r) => r.release), ['app@1.4.1', 'app@1.5.0']);
        const lib = { repository: 'lib', branch: 'release/1.5.0' };
        for (const type of ['open', 'reveal', 'diff', 'remove']) { await view.handle({ type, ...lib }); }
        kept = true;
        await view.handle({ type: 'remove', ...lib });
        await view.handle({ type: 'open', repository: 'lib', branch: 'release/9.9.9' });
        await view.handle({ type: 'openExplorer', release: 'app@1.5.0' });
        assert.deepEqual(calls, [
            'open lib@release-1.5.0', 'reveal lib@release-1.5.0', 'diff release/1.5.0 main',
            'confirm Remove release/1.5.0 of lib? Its worktree lib@release-1.5.0, the local branch and the remote branch are deleted.', 'remove lib release/1.5.0',
            'confirm Remove release/1.5.0 of lib? Its worktree lib@release-1.5.0, the local branch and the remote branch are deleted.', 'remove lib release/1.5.0',
            'error release/1.5.0 of lib was kept: the worktree has uncommitted changes',
            'error release/9.9.9 of lib is no longer registered: refresh.',
            'explorer app@1.5.0',
        ]);
        assert.equal(posted.length, 3, 'drawn on ready and after each removal');
    });

    test('CRH-4: BRANCH LOG', async () => {
        const posted: BranchLogModel[] = [];
        const view = new BranchLogView({ log: branchLog, branches: async () => branches(), post: (m) => posted.push(m.view) });
        await view.handle({ type: 'ready' });
        await view.handle({ type: 'filter', release: 'app@1.5.0' });
        await view.handle({ type: 'refresh' });
        assert.deepEqual(posted.map((p) => p.entries.length), [5, 3, 3]);
        assert.deepEqual(posted[2].filters.selected, { release: 'app@1.5.0' });
    });
});
