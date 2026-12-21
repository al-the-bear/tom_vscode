/* eslint-disable @typescript-eslint/naming-convention -- YAML keys, repositories and testkit run names as data */
/**
 * The issue views' host side (collab_execution 11_cex1): services/issueViews.ts and services/issueFlowStatus.ts on fake
 * ports, services/issuekitRunner.ts `runIssuekitAsync`, handlers/issueViews-handler.ts's view ids, and the @WS panels'
 * batched loading (handlers/issuesPanel-handler.ts).
 *
 *   IVH-1 INCOMING per quest: only the quest's own incoming repositories are read (a refused one is named, not read);
 *         each batch is heard; a repository that cannot be read is greyed; accepted and rejected reports are left out
 *   IVH-2 ACCEPTED and VERIFICATION on the fixture quest: the archive only with `archived`; the test states from
 *         issuekit's aggregate; issuekit missing or failing is named and the entries still listed
 *   IVH-3 the unowned repositories (no quest takes them in, open reports); the Issue flow snapshot: the first call reads
 *         in the background and says it is reading, then the data; finding the unowned keeps the intake
 *   IVH-4 the lookup: issuekit runs as the build-tool lookup finds it, `missing` without one, the output of a failure
 *   IVH-5 the three view ids are stable: ISSUE_VIEW_IDS, package.json's views (INCOMING and ACCEPTED in @TOM PRODUCT since
 *         10_rcy7, ISSUE VERIFICATION in @TOM RELEASE since 10_rcy6), the registration
 *   IVH-6 the @WS panels: several repositories in one message, loaded in batches with a cache (Refresh clears it); a
 *         repository that cannot be read is greyed (`reposGreyed`) and the others are posted
 *   IVH-7 INCOMING with forwarded reports: a report forwarded to another quest leaves its quest; one forwarded here
 *         from a repository the quest does not take in is found by the search (owners of the known repositories)
 *         and listed once, marked; one in an unknown repository is not; a failed search is greyed
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { acceptedState, incomingState, unownedState, verificationState, type IssueViewsPorts } from '../../services/issueViews.js';
import { findUnownedRepositories, issueFlowSnapshot, readIssueFlow, resetIssueFlowStatus } from '../../services/issueFlowStatus.js';
import { runIssuekitAsync } from '../../services/issuekitRunner.js';
import { BatchedLoader } from '../../utils/issueViewEngine.js';
import type { IncomingReportInput } from '../../utils/issueItems.js';
import { ISSUE_VIEW_IDS } from '../issueViews-handler.js';
import { handleIssuesPanelMessage } from '../issuesPanel-handler.js';
import { registerIssueProvider } from '../../services/issueProvider.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const EXT = path.resolve(__dirname, '..', '..', '..');
const FIXTURE_QUESTS = path.join(EXT, 'src', 'utils', '__tests__', 'fixtures', 'issue-views', '_ai', 'quests');

function ports(over: Partial<IssueViewsPorts> = {}, read: string[] = []): IssueViewsPorts {
    const folders: Record<string, string> = { qf: path.join(FIXTURE_QUESTS, 'qf') };
    return {
        quests: () => ['qf', 'other'],
        questFolder: (q) => folders[q],
        repositories: async () => [
            { path: 'app', url: 'git@github.com:al-the-bear/qf_app.git', projects: ['QFAPP'] },
            { path: 'shared', url: 'git@github.com:al-the-bear/shared.git', projects: ['SHARED'] },
            { path: 'stray', url: 'git@github.com:al-the-bear/stray.git', projects: [] },
        ],
        openReports: async (repo) => {
            read.push(repo);
            if (repo === 'al-the-bear/qf_reports') { throw new Error('Not Found'); }
            return [
                { number: 1, title: `report of ${repo}`, state: 'open', labels: ['awaiting-confirmation'], author: { name: 'rep' } },
                { number: 2, title: 'taken', state: 'open', labels: ['tom-issue:QF-alqaab'] },
            ];
        },
        statuses: () => ['open', 'in_triage', 'closed'],
        issuekit: async () => ({ ok: true, output: JSON.stringify([{ project: 'QFAPP', testId: 'QF-alqaab-PAR-1', description: '', issue: 'QF-alqaab', results: { '1212_1000': 'OK' } }]) }),
        issuekitSettings: () => ({ file: '/w/buildkit_master.yaml', settings: { issue_tracking: { tests_repo: 'al-the-bear/tom_tests' }, tests_clone: '../tom_tests' } }),
        ...over,
    };
}

describe('the issue views\' host (11_cex1)', () => {
    test('IVH-1: INCOMING per quest', async () => {
        const read: string[] = [];
        const p = ports({}, read);
        const parts: Json[] = [];
        const loader = new BatchedLoader<IncomingReportInput[]>({ load: (r) => p.openReports(r), batchSize: 1 });
        const s = await incomingState(p, 'qf', loader, (rows, greyed) => parts.push([rows.length, greyed.length]));
        assert.deepEqual(s.repos, ['al-the-bear/qf_app', 'al-the-bear/qf_reports'], 'its products\' repository and issue_intake.add');
        assert.deepEqual(read.sort(), ['al-the-bear/qf_app', 'al-the-bear/qf_reports'], 'no other quest\'s repository is read');
        assert.deepEqual(s.rows.map((r) => [r.repo, r.number, r.awaitingConfirmation]), [['al-the-bear/qf_app', 1, true]], 'the accepted report left out');
        assert.deepEqual(s.greyed, [{ key: 'al-the-bear/qf_reports', error: 'Not Found' }]);
        assert.deepEqual(parts, [[1, 0], [0, 1]], 'each batch heard');
        assert.deepEqual(s.refused, []);
        // Another quest claims the same repository: refused for both, named, not read.
        const claimed = ports({ quests: () => ['qf', 'twin'], questFolder: (q) => (q === 'qf' || q === 'twin' ? path.join(FIXTURE_QUESTS, 'qf') : undefined) });
        const s2 = await incomingState(claimed, 'qf', new BatchedLoader({ load: (r) => claimed.openReports(r) }));
        assert.deepEqual([s2.repos, s2.refused.sort()], [[], ['al-the-bear/qf_app', 'al-the-bear/qf_reports']]);
        const none = await incomingState(p, 'other', loader);
        assert.deepEqual([none.repos, none.rows], [[], []], 'a quest without a quest.yaml takes nothing in');
    });

    test('IVH-2: ACCEPTED and VERIFICATION', async () => {
        const p = ports();
        const live = acceptedState(p, 'qf', false);
        assert.deepEqual([live.files, live.rows.map((r) => r.id)], [['issues.app.qf.todo.yaml'], ['QF-alqaab', 'QF-alqaac']]);
        const all = acceptedState(p, 'qf', true);
        assert.deepEqual(all.rows.map((r) => `${r.id}:${r.archived}`), ['QF-alqaab:false', 'QF-alqaac:false', 'QF-alqaaa:true']);
        assert.deepEqual(acceptedState(p, 'other', true).rows, []);
        const v = await verificationState(p, 'qf');
        assert.equal(v.issuekit, 'ok');
        assert.deepEqual(v.groups.map((g) => [g.issue, g.tests.map((t) => `${t.testId}:${t.state}`)]), [
            ['QF-alqaab', ['QF-alqaab-PAR-1:OK', 'QF-alqaab-PAR-2:not run']], ['QF-alqaaa', ['QF-alqaaa-CFG-1:not run']],
        ]);
        const args: string[][] = [];
        const missing = await verificationState(ports({ issuekit: async (a) => { args.push(a); return { ok: false, output: '', missing: true }; } }), 'qf');
        assert.deepEqual(args, [[':aggregate', '-n', '--output=json']], 'the dry run: nothing written to the tests repository');
        assert.equal(missing.issuekit, 'missing');
        assert.equal(missing.groups.length, 2, 'the entries are listed without states');
        const failed = await verificationState(ports({ issuekit: async () => ({ ok: false, output: 'Scanning…\nError: no projects found' }) }), 'qf');
        assert.equal(failed.issuekit, 'Error: no projects found');
    });

    test('IVH-3: the unowned repositories; the Issue flow snapshot', async () => {
        const read: string[] = [];
        const p = ports({}, read);
        const u = await unownedState(p, new BatchedLoader({ load: (r) => p.openReports(r) }));
        assert.deepEqual(u.unowned, ['al-the-bear/shared', 'al-the-bear/stray']);
        assert.ok(!read.includes('al-the-bear/qf_app'), 'an owned repository is not read');
        resetIssueFlowStatus();
        let ready = 0;
        assert.deepEqual(issueFlowSnapshot(p, () => { ready++; }), { reading: true });
        await readIssueFlow(p);
        await new Promise((r) => setTimeout(r, 0));
        assert.equal(ready, 1, 'the page is refreshed once the background read is done');
        const snap = issueFlowSnapshot(p);
        assert.deepEqual([snap.intake?.byQuest.qf, snap.testRepository, snap.testsClone, snap.settingsFile], [['al-the-bear/qf_app', 'al-the-bear/qf_reports'], 'al-the-bear/tom_tests', '../tom_tests', '/w/buildkit_master.yaml']);
        await findUnownedRepositories(p);
        const after = issueFlowSnapshot(p);
        assert.deepEqual([after.unowned, after.intake?.byQuest.qf.length], [['al-the-bear/shared', 'al-the-bear/stray'], 2], 'the intake is kept');
        await readIssueFlow(ports({ repositories: async () => { throw new Error('buildkit failed'); } }));
        assert.equal(issueFlowSnapshot(p).error, 'buildkit failed');
        resetIssueFlowStatus();
    });

    test('IVH-4: the lookup', async () => {
        assert.deepEqual(await runIssuekitAsync('/w', [':list'], { resolve: () => undefined }), { ok: false, missing: true, output: '' });
        const calls: Json[] = [];
        const ok = await runIssuekitAsync('/w', [':aggregate', '-n'], { resolve: () => '/bin/issuekit', exec: async (f, a, cwd) => { calls.push([f, a, cwd]); return '[]'; } });
        assert.deepEqual([ok, calls], [{ ok: true, output: '[]' }, [['/bin/issuekit', [':aggregate', '-n'], '/w']]]);
        const bad = await runIssuekitAsync('/w', [':x'], { resolve: () => '/bin/issuekit', exec: async () => { throw Object.assign(new Error('exit 2'), { stdout: 'partial', stderr: 'Error: unknown command' }); } });
        assert.deepEqual(bad, { ok: false, output: 'partial\nError: unknown command' });
    });

    test('IVH-5: the three view ids are stable', () => {
        assert.deepEqual(ISSUE_VIEW_IDS, { incoming: 'tomAi.incomingIssues', accepted: 'tomAi.acceptedIssues', verification: 'tomAi.issueVerification' });
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
        const viewsOf = (container: string): string[][] => (pkg.contributes.views[container] as Json[]).map((v) => [v.id, v.name, v.type]);
        for (const [id, name, container] of [['tomAi.incomingIssues', 'INCOMING ISSUES', 'tomAi-product-sidebar'], ['tomAi.acceptedIssues', 'ACCEPTED ISSUES', 'tomAi-product-sidebar'], ['tomAi.issueVerification', 'ISSUE VERIFICATION', 'tomAi-release-sidebar']]) {
            assert.ok(viewsOf(container).some((v) => v[0] === id && v[1] === name && v[2] === 'webview'), `${id} in ${container}`);
        }
        const sidebar = fs.readFileSync(path.join(EXT, 'src', 'handlers', 'sidebarNotes-handler.ts'), 'utf8');
        assert.match(sidebar, /\.\.\.registerIssueViews\(context\)/);
    });

    test('IVH-6: the @WS panels load several repositories in batches', async () => {
        const loads: string[] = [];
        registerIssueProvider({
            providerId: 'github', displayName: 'GitHub', discoverRepos: () => [],
            listIssues: async (repo: string) => { loads.push(repo); if (repo === 'o/locked') { throw new Error('403 Forbidden'); } return [{ number: 1, title: repo }]; },
        } as Json);
        const posted: Json[] = [];
        const webview = { postMessage: (m: Json) => { posted.push(m); return Promise.resolve(true); } } as Json;
        await handleIssuesPanelMessage({ type: 'loadIssues', repoIds: ['o/a', 'o/locked', 'o/b'], state: 'all', panelMode: 'issues' }, webview);
        assert.deepEqual(posted.filter((m) => m.type === 'issues').map((m) => m.repoId).sort(), ['o/a', 'o/b']);
        assert.deepEqual(posted.find((m) => m.type === 'reposGreyed').repos, [{ repoId: 'o/locked', error: '403 Forbidden' }]);
        assert.equal(posted.some((m) => m.type === 'issuesError'), false, 'one unreadable repository does not end the list');
        posted.length = 0;
        await handleIssuesPanelMessage({ type: 'loadIssues', repoIds: ['o/a', 'o/b'], state: 'all', panelMode: 'issues' }, webview);
        assert.deepEqual(loads.sort(), ['o/a', 'o/b', 'o/locked'], 'cached: not loaded again');
        assert.equal(posted.filter((m) => m.type === 'issues').length, 2, 'the cached ones posted');
        await handleIssuesPanelMessage({ type: 'loadIssues', repoIds: ['o/a'], state: 'all', refresh: true, panelMode: 'issues' }, webview);
        assert.equal(loads.filter((r) => r === 'o/a').length, 2, 'Refresh loads again');
        const main = fs.readFileSync(path.join(EXT, 'media', 'issuesPanel', 'main.js'), 'utf8');
        assert.match(main, /type: 'loadIssues', repoIds: ids/);
        assert.match(main, /case 'reposGreyed':/);
    });

    test('IVH-7: INCOMING with forwarded reports', async () => {
        const searched: Array<[string, string[]]> = [];
        const p = ports({
            openReports: async (repo) => [
                { number: 1, title: `stays in ${repo}`, state: 'open', labels: [] },
                { number: 2, title: 'forwarded away', state: 'open', labels: ['tom-quest:other'] },
                { number: 3, title: 'forwarded here, own repo', state: 'open', labels: ['tom-quest:qf'] },
            ],
            forwardedReports: async (quest, owners) => {
                searched.push([quest, [...owners]]);
                return [
                    { repo: 'al-the-bear/stray', report: { number: 7, title: 'from stray', state: 'open', labels: ['tom-quest:qf'] } },
                    { repo: 'al-the-bear/qf_app', report: { number: 3, title: 'forwarded here, own repo', state: 'open', labels: ['tom-quest:qf'] } },
                    { repo: 'someone/else', report: { number: 9, title: 'not a known repository', state: 'open', labels: ['tom-quest:qf'] } },
                ];
            },
        });
        const s = await incomingState(p, 'qf', new BatchedLoader({ load: (r) => p.openReports(r) }));
        assert.deepEqual(searched, [['qf', ['al-the-bear']]], 'searched in the known repositories\' owners');
        const titles = s.rows.map((r) => `${r.repo}#${r.number}${r.forwarded ? ' (forwarded)' : ''}`);
        assert.ok(!titles.some((t) => t.endsWith('#2')), 'the report forwarded away is not listed');
        assert.ok(titles.includes('al-the-bear/stray#7 (forwarded)'), 'forwarded here from a repository qf does not take in');
        assert.equal(titles.filter((t) => t === 'al-the-bear/qf_app#3 (forwarded)').length, 1, 'listed once');
        assert.ok(!titles.some((t) => t.startsWith('someone/else')), 'an unknown repository is not listed');
        const failing = ports({ forwardedReports: async () => { throw new Error('rate limited'); } });
        const f = await incomingState(failing, 'qf', new BatchedLoader({ load: (r) => failing.openReports(r) }));
        assert.ok(f.greyed.some((g) => g.key === 'forwarded reports' && g.error === 'rate limited'));
    });
});
