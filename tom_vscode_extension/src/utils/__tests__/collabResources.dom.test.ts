/**
 * RESOURCE LEASES, BRANCHES and BRANCH LOG (media/resourceLeases, media/branches, media/branchLog) in a JSDOM running
 * the real scripts, fed the real models (utils/resourceLeasesView.ts, utils/branchesView.ts) of the fixture
 * `_collabResourcesFixture.ts`; the host is the posted messages.
 *
 *   CRD-1 RESOURCE LEASES: the release lease under *Releases* with its release run; repository → lease, the own lease
 *         of a failed process item (todo, group, release todo, mode with its level; Release), a stale lease (Clean
 *         up), a live one of another machine (Free), the unreadable table (Reset…); the waiting item; the log
 *   CRD-2 RESOURCE LEASES' actions and the log filters; the tables read (recent leases, held, the named table) and a
 *         branch's lease
 *   CRD-3 BRANCHES: release branches first (release → repository → branch), then the other kinds; per branch the
 *         worktree, state, ahead / behind, dirty, review, lease, *behind* after its merge, why a merge was refused;
 *         the actions (Remove… only on a merged branch; Release explorer on a release branch)
 *   CRD-4 BRANCH LOG: newest first, *review off* with its level on a merge without review, the filters
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { branchLeaseHolder, buildResourceLeasesView, leaseRepositoriesToRead } from '../resourceLeasesView';
import { buildBranchLogView, buildBranchesView } from '../branchesView';
import { KEY, NOW, branchLog, branches, leaseTables, leasesInput } from './_collabResourcesFixture';

const ROOT = join(__dirname, '..', '..', '..');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function page(name: string, view: unknown): { w: Win; posted: Array<Record<string, unknown>> } {
    const asset = (file: string): string => readFileSync(join(ROOT, 'media', name, file), 'utf-8');
    const body = asset('index.html').split('<body>')[1].split('<script')[0];
    const dom = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    const posted: Array<Record<string, unknown>> = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))) });
    w.eval(asset('main.js'));
    w.dispatchEvent(new w.MessageEvent('message', { data: JSON.parse(JSON.stringify({ type: 'state', view })) }));
    return { w, posted };
}
const q = (w: Win, sel: string): Win => w.document.querySelector(sel);
const all = (w: Win, sel: string): Win[] => [...w.document.querySelectorAll(sel)];
const text = (el: Win): string => el.textContent.replace(/\s+/g, ' ').trim();
const change = (w: Win, id: string, value: string): void => {
    const s = q(w, `#${id}`);
    s.value = value;
    s.dispatchEvent(new w.Event('change', { bubbles: true }));
};

describe('RESOURCE LEASES, BRANCHES, BRANCH LOG', () => {
    test('CRD-1: RESOURCE LEASES', () => {
        const { w, posted } = page('resourceLeases', buildResourceLeasesView(leasesInput()));
        assert.deepEqual(posted, [{ type: 'ready' }]);
        const rel = q(w, '.release[data-release="app@1.x"]');
        assert.match(text(rel), /^app@1\.x\s*q\/rel-app-1_5_0\/rel150\s*release run rel-app-1_5_0 · release todo rel150\s*named:\/\/release\/app@1\.x/);
        assert.deepEqual(all(w, '.repository').map((r: Win) => r.dataset.repository), [KEY('app'), KEY('lib')], 'the release lease only under Releases');
        assert.deepEqual(all(w, `.repository[data-repository="${KEY('app')}"] .lease`).map((l: Win) => l.dataset.id), ['L1', 'L2', 'L3']);
        const own = q(w, '.lease[data-id="L1"]');
        assert.match(text(own), /^q\/dev\/g1\s*own\s*held by a failed item\s*item item1 · todo g1 · group grp · release todo rel150\s*mode releasebranch-strict \(release-todo rel150\) · claim/);
        assert.deepEqual([...own.querySelectorAll('button')].map(text), ['Release']);
        assert.match(text(q(w, '.lease[data-id="L2"]')), /core\/work\/c1\s*stale.*bomber · claimed 2026-12-17T08:00:00Z · renewed 2026-12-17T09:00:00Z\s*Clean up$/);
        assert.match(text(q(w, '.lease[data-id="L3"]')), /core\/merge\s*merge.*Free$/);
        assert.match(text(q(w, `.repository[data-repository="${KEY('lib')}"]`)), /^lib\s*lease table unreadable\s*the lease table is unreadable \(unknown format 9\).*Reset…$/);
        assert.match(text(q(w, '.refusing')), /git:\/\/github\.com\/al\/strict/);
        assert.match(text(q(w, '.waiting[data-id="item2"]')), /^Do c2 q\/docs · since 2026-12-17T09:40:00Z · attempt 3\s*waiting for .*#doc\/ \(held by core\/work\/c1\)\s*Proceed anyway$/);
        assert.deepEqual(all(w, '.log .entry').map((e: Win) => e.querySelector('b').textContent), ['wait-start', 'claim', 'git-error', 'claim'], 'newest first');
    });

    test('CRD-2: RESOURCE LEASES\' actions; what is read', () => {
        const { w, posted } = page('resourceLeases', buildResourceLeasesView(leasesInput()));
        posted.length = 0;
        for (const s of ['.lease[data-id="L1"] button.release', '.lease[data-id="L2"] button.cleanUp', '.lease[data-id="L3"] button.free', 'button.reset', 'button.proceedAnyway', 'button.refresh']) { q(w, s).click(); }
        change(w, 'logRepository', KEY('lib'));
        assert.deepEqual(posted, [
            { type: 'release', repository: KEY('app'), id: 'L1' }, { type: 'cleanUp', repository: KEY('app'), id: 'L2' }, { type: 'free', repository: KEY('app'), id: 'L3' },
            { type: 'reset', repository: KEY('lib') }, { type: 'proceedAnyway', id: 'item2' }, { type: 'refresh' }, { type: 'filter', repository: KEY('lib') },
        ]);
        const filtered = buildResourceLeasesView({ ...leasesInput(), logFilter: { quest: 'core' } });
        assert.deepEqual([filtered.log.map((e) => e.repository), filtered.filters.quests, filtered.filters.selected], [[KEY('old')], ['core', 'q'], { quest: 'core' }]);
        assert.deepEqual(leaseRepositoriesToRead(leasesInput().log, [KEY('app')], KEY('root'), NOW), [KEY('app'), KEY('root')], 'the last day\'s, the held, the named table');
        assert.equal(branchLeaseHolder(leaseTables(), KEY('app'), 'release/1.5.0'), 'q/dev/g1 (work)');
        assert.equal(branchLeaseHolder(leaseTables(), KEY('app'), 'release/1.4.1'), 'core/merge (merge)', 'a whole-repository claim covers every branch');
        assert.equal(branchLeaseHolder(leaseTables(), KEY('lib'), 'release/1.5.0'), undefined);
    });

    test('CRD-3: BRANCHES', () => {
        const view = buildBranchesView({ branches: branches(), log: branchLog(), leaseOf: (b) => (b.repository === 'app' && b.branch === 'release/1.5.0' ? 'q/dev/g1 (work)' : undefined) });
        const { w, posted } = page('branches', view);
        const sections = all(w, '.release, .kind').map((s: Win) => s.dataset.release ?? `kind:${s.dataset.kind}`);
        assert.deepEqual(sections, ['app@1.4.1', 'app@1.5.0', 'kind:todo'], 'release branches first');
        assert.deepEqual(all(w, '.release[data-release="app@1.5.0"] .branch').map((b: Win) => b.dataset.repository), ['app', 'lib']);
        const app = q(w, '.release[data-release="app@1.5.0"] .branch[data-repository="app"]');
        assert.match(text(app), /^release\/1\.5\.0\s*active\s*↑3 ↓1\s*dirty\s*app@release-1\.5\.0 → main\s*def5678 work\s*review: not passed: the review of g1 has no verdict yet\s*lease: q\/dev\/g1 \(work\)\s*merge refused: reviewNotPassed: .*\s*Open\s*Reveal\s*Diff\s*Release explorer$/);
        const lib = q(w, '.branch[data-repository="lib"]');
        assert.match(text(lib), /merged.*review: review off \(g1: no_review, set on the run\)\s*behind\s*the main clone after the merge: it has uncommitted changes\s*Open\s*Reveal\s*Diff\s*Remove…\s*Release explorer$/);
        assert.match(text(q(w, '.branch[data-repository="app"][data-branch="release/1.4.1"]')), /worktree-missing.*review: passed/);
        posted.length = 0;
        for (const s of ['.branch[data-repository="lib"] button.open', '.branch[data-repository="lib"] button.reveal', '.branch[data-repository="lib"] button.diff', '.branch[data-repository="lib"] button.remove', 'button.refresh']) { q(w, s).click(); }
        const lb = { repository: 'lib', branch: 'release/1.5.0' };
        assert.deepEqual(posted, [{ type: 'open', ...lb }, { type: 'reveal', ...lb }, { type: 'diff', ...lb }, { type: 'remove', ...lb }, { type: 'refresh' }]);
        // A release branch opens its release in the RELEASE EXPLORER (10_cex4); a branch of another kind has no link.
        posted.length = 0;
        q(w, '.branch[data-repository="lib"] button.openExplorer').click();
        assert.deepEqual(posted, [{ type: 'openExplorer', release: 'app@1.5.0' }]);
        assert.equal(q(w, '.kind .branch button.openExplorer'), null);
    });

    test('CRD-4: BRANCH LOG', () => {
        const { w, posted } = page('branchLog', buildBranchLogView(branchLog(), branches()));
        assert.deepEqual(all(w, '.entry').map((e: Win) => e.dataset.action), ['create', 'fast-forward-failed', 'merge', 'refuse', 'create'], 'newest first');
        assert.equal(text(q(w, '.entry[data-action="merge"] .reviewOff')), 'review off (g1: no_review, set on the run)');
        assert.deepEqual(all(w, '#kind option').map((o: Win) => o.value), ['', 'other', 'release', 'todo']);
        posted.length = 0;
        change(w, 'kind', 'release');
        q(w, 'button.refresh').click();
        assert.deepEqual(posted, [{ type: 'filter', kind: 'release' }, { type: 'refresh' }]);
        const filtered = buildBranchLogView(branchLog(), branches(), { kind: 'release', repository: 'app' });
        assert.deepEqual(filtered.entries.map((e) => e.action), ['refuse', 'create']);
        assert.deepEqual(buildBranchLogView(branchLog(), branches(), { release: 'app@1.5.0' }).entries.map((e) => e.action), ['merge', 'refuse', 'create']);
    });
});
