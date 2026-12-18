/* eslint-disable @typescript-eslint/naming-convention -- YAML keys, repositories and testkit run names as data */
/**
 * The issue views' pure parts (collab_execution 11_cex1): utils/issueIntake.ts, utils/issueItems.ts,
 * utils/issueViewEngine.ts, utils/issueFlowSection.ts.
 *
 *   IV-1 the ownership check: a quest's incoming repositories are its products' repositories plus `issue_intake.add`
 *        minus `exclude`; a repository two quests take in is refused (in neither list, named with both quests); a
 *        repository with open reports no quest takes in is unowned
 *   IV-2 ACCEPTED: the issue files of a quest (the archive only on request), read from the fixture
 *        (`fixtures/issue-views`): the items with their product, flow status, severity, candidate, change items, report,
 *        test entries; the archived item marked
 *   IV-3 ISSUE VERIFICATION: issuekit's aggregate JSON (its table followed by summary lines) read; each issue's tests
 *        grouped with their latest run's state, a test no run names `not run`, a test the scan found but the entry
 *        lacks added
 *   IV-4 INCOMING: the open reports neither accepted nor rejected, with the panel's status and awaiting-confirmation
 *   IV-5 the engine: the multi-select filter (empty facets pass, any of a row's values), the search on every word, the
 *        facet values with counts in order; batched loading (at most N at a time, each batch heard, cached within its
 *        time, a failure greyed and kept, the others going on; clear loads again)
 *   IV-7 a forwarded report (`tom-quest:<quest>`): left out of every other quest's INCOMING, marked in its own
 *   IV-6 the Status Page's Issue flow section: the quests' repositories, the refused claims, the unowned ones or a note
 *        that they were not looked for, the global test repository; the three actions
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml } from 'yaml';

import { githubRepoOf, incomingRepositories, issueIntakeOf, unownedRepositories } from '../issueIntake';
import { aggregateRows, firstJsonArray, forwardedQuestOf, incomingRows, issueFileInfo, issueRows, verificationGroups, ISSUE_LIFECYCLE } from '../issueItems';
import { BatchedLoader, facetValues, matchesFilter, matchesSearch } from '../issueViewEngine';
import { issueFlowSectionHtml } from '../issueFlowSection';

const EXT = path.resolve(__dirname, '..', '..', '..');
const QF = path.join(EXT, 'src', 'utils', '__tests__', 'fixtures', 'issue-views', '_ai', 'quests', 'qf');

describe('the issue views (11_cex1)', () => {
    test('IV-1: the ownership check', () => {
        assert.equal(githubRepoOf('git@github.com:Al-The-Bear/tom_uam.git'), 'al-the-bear/tom_uam');
        assert.equal(githubRepoOf('https://github.com/al-the-bear/tom_uam'), 'al-the-bear/tom_uam');
        assert.equal(githubRepoOf('al-the-bear/x'), 'al-the-bear/x');
        assert.equal(githubRepoOf('git@gitlab.com:o/r.git'), undefined);
        assert.equal(githubRepoOf(undefined), undefined);
        const repos = [
            { path: 'a', url: 'git@github.com:o/app.git', projects: ['APP', 'LIB'] },
            { path: 'b', url: 'git@github.com:o/shared.git', projects: ['SH'] },
            { path: 'c', url: 'git@github.com:o/tools.git', projects: ['TL'] },
            { path: 'd', projects: ['NOREMOTE'] },
        ];
        const r = incomingRepositories([
            { quest: 'q1', projects: ['APP', 'SH'], add: ['o/reports'], exclude: [] },
            { quest: 'q2', projects: ['SH', 'TL'], exclude: ['o/tools'] },
            { quest: 'q3', projects: ['NOREMOTE'] },
        ], repos);
        assert.deepEqual(r.byQuest, { q1: ['o/app', 'o/reports'], q2: [], q3: [] }, 'o/shared refused for both; o/tools excluded by q2');
        assert.deepEqual(r.claimedTwice, [{ repo: 'o/shared', quests: ['q1', 'q2'] }]);
        assert.deepEqual(r.owner, { 'o/app': 'q1', 'o/reports': 'q1' });
        assert.deepEqual(unownedRepositories(['o/app', 'O/Shared', 'o/tools', 'git@github.com:o/new.git'], r), ['o/new', 'o/shared', 'o/tools']);
        assert.deepEqual(issueIntakeOf({ issue_intake: { add: ['o/a', ''], exclude: 'x' } }), { add: ['o/a'], exclude: [] });
        assert.deepEqual(issueIntakeOf(undefined), { add: [], exclude: [] });
        const record = parseYaml(fs.readFileSync(path.join(QF, 'quest.yaml'), 'utf8'));
        assert.deepEqual(issueIntakeOf(record), { add: ['al-the-bear/qf_reports'], exclude: [] });
    });

    test('IV-2: ACCEPTED read from the fixture', () => {
        assert.deepEqual(issueFileInfo('issues.qf.todo.yaml', 'qf'), { archived: false });
        assert.deepEqual(issueFileInfo('issues-archived.app.qf.todo.yaml', 'qf'), { archived: true, product: 'app' });
        assert.equal(issueFileInfo('todos.qf.todo.yaml', 'qf'), undefined);
        assert.equal(issueFileInfo('issues.app.other.todo.yaml', 'qf'), undefined);
        assert.equal(issueFileInfo('issues-deleted.qf.todo.yaml', 'qf'), undefined, 'issues have no -deleted sibling');
        const files = fs.readdirSync(QF).filter((n) => issueFileInfo(n, 'qf')).sort()
            .map((name) => ({ name, items: (parseYaml(fs.readFileSync(path.join(QF, name), 'utf8')) as { todos: unknown[] }).todos }));
        const rows = issueRows(files, 'qf');
        assert.deepEqual(rows.map((r) => [r.id, r.status, r.archived]), [['QF-alqaab', 'testing', false], ['QF-alqaac', 'blocked', false], ['QF-alqaaa', 'closed', true]], 'live first, each newest first');
        const [first, second, archived] = rows;
        assert.deepEqual([first.product, first.severity, first.candidate, first.reporter, first.file], ['app', 'high', 'qf/04_cand_alqaab-empty-arrays', 'octocat', 'issues.app.qf.todo.yaml']);
        assert.deepEqual(first.report, { repo: 'al-the-bear/qf_reports', number: 17, url: 'https://github.com/al-the-bear/qf_reports/issues/17' });
        assert.deepEqual(first.tests, [{ project: 'QFAPP', module: 'parser', ids: ['QF-alqaab-PAR-1', 'QF-alqaab-PAR-2'] }]);
        assert.deepEqual([second.severity, second.reporter, second.report], ['normal', 'alexis', undefined]);
        assert.deepEqual([archived.product, archived.changeItems], [undefined, ['app@1.0.1#CI-2']]);
        assert.equal(issueRows([{ name: 'issues.qf.todo.yaml', items: [{ id: 'x1', title: 'a todo' }] }], 'qf').length, 0, 'only issue items');
        assert.deepEqual([...ISSUE_LIFECYCLE], ['new', 'analyzed', 'assigned', 'testing', 'verifying', 'resolved', 'closed']);
    });

    test('IV-3: ISSUE VERIFICATION', () => {
        const out = 'Scanning…\n' + JSON.stringify([
            { project: 'QFAPP', testId: 'QF-alqaab-PAR-1', description: 'parses []', issue: 'QF-alqaab', results: { '1210_0900': 'X', '1212_1000': 'OK' } },
            { project: 'QFAPP', testId: 'QF-alqaab-PAR-3', description: 'nested []', issue: 'QF-alqaab', results: {} },
            { project: 'QFAPP', testId: 'QF-alqaaa-CFG-1', description: 'cfg', issue: 'QF-alqaaa', results: { '1205_0800': 'OK' } },
        ], null, 2) + '\n\nNo changes between the last two runs.\nWould write x and y';
        assert.equal(firstJsonArray('nothing here').length, 0);
        assert.equal(firstJsonArray('[broken').length, 0);
        const agg = aggregateRows(out);
        assert.equal(agg.length, 3);
        const rows = issueRows([
            { name: 'issues.app.qf.todo.yaml', items: (parseYaml(fs.readFileSync(path.join(QF, 'issues.app.qf.todo.yaml'), 'utf8')) as { todos: unknown[] }).todos },
            { name: 'issues-archived.qf.todo.yaml', items: (parseYaml(fs.readFileSync(path.join(QF, 'issues-archived.qf.todo.yaml'), 'utf8')) as { todos: unknown[] }).todos },
        ], 'qf');
        const groups = verificationGroups(rows, agg);
        assert.deepEqual(groups.map((g) => [g.issue, g.status, g.tests.map((t) => `${t.testId}:${t.state}`)]), [
            ['QF-alqaab', 'testing', ['QF-alqaab-PAR-1:OK', 'QF-alqaab-PAR-2:not run', 'QF-alqaab-PAR-3:not run']],
            ['QF-alqaaa', 'closed', ['QF-alqaaa-CFG-1:OK']],
        ], 'the latest run wins; the issue without tests is left out; a scanned test the entry lacks is added');
        assert.equal(groups[0].tests[0].run, '1212_1000');
        assert.equal(groups[0].tests[0].module, 'parser');
    });

    test('IV-4: INCOMING', () => {
        const rows = incomingRows('o/app', [
            { number: 1, title: 'open', state: 'open', labels: ['in_triage', 'awaiting-confirmation'], author: { name: 'rep' }, url: 'u1' },
            { number: 2, title: 'accepted', state: 'open', labels: ['tom-issue:QF-alqaab'] },
            { number: 3, title: 'rejected', state: 'closed', labels: ['tom-rejected'] },
            { number: 4, title: 'closed', state: 'closed', labels: [] },
            { number: 5, title: 'plain', state: 'open', labels: ['bug'] },
        ], ['open', 'in_triage', 'assigned', 'closed']);
        assert.deepEqual(rows.map((r) => [r.number, r.status, r.awaitingConfirmation, r.author]), [[1, 'in_triage', true, 'rep'], [5, 'open', false, '']]);
        assert.equal(rows[0].repo, 'o/app');
    });

    test('IV-7: forwarded reports', () => {
        const reports = [
            { number: 1, title: 'here', state: 'open', labels: ['tom-quest:qf'] },
            { number: 2, title: 'away', state: 'open', labels: ['tom-quest:other'] },
            { number: 3, title: 'plain', state: 'open', labels: [] },
        ];
        const rows = incomingRows('o/app', reports, ['open', 'closed'], 'qf');
        assert.deepEqual(rows.map((r) => [r.number, r.forwarded ?? false]), [[1, true], [3, false]], 'the one forwarded away left out, the one forwarded here marked');
        assert.deepEqual(incomingRows('o/app', reports, ['open', 'closed']).map((r) => r.number), [1, 2, 3], 'without a quest nothing is filtered');
        assert.equal(forwardedQuestOf(['bug', 'tom-quest:qf']), 'qf');
        assert.equal(forwardedQuestOf(['bug']), undefined);
    });

    test('IV-5: the engine', async () => {
        const rows = [{ s: 'new', r: 'o/a', t: ['x'] }, { s: 'testing', r: 'o/b', t: ['x', 'y'] }, { s: 'new', r: 'o/b', t: [] }];
        const valueOf = (row: typeof rows[0], f: string): string | readonly string[] => (f === 'status' ? row.s : f === 'repo' ? row.r : row.t);
        assert.equal(rows.filter((r) => matchesFilter(r, {}, valueOf)).length, 3);
        assert.equal(rows.filter((r) => matchesFilter(r, { status: [], repo: [] }, valueOf)).length, 3, 'an empty facet passes');
        assert.deepEqual(rows.filter((r) => matchesFilter(r, { status: ['new'], repo: ['o/b'] }, valueOf)).map((r) => r.s + r.r), ['newo/b']);
        assert.equal(rows.filter((r) => matchesFilter(r, { tag: ['y'] }, valueOf)).length, 1, 'any of a row\'s values');
        assert.equal(rows.filter((r) => matchesFilter(r, { tag: [''] }, valueOf)).length, 0);
        assert.deepEqual(facetValues(rows, 'status', valueOf, ['testing', 'new']), [{ value: 'testing', count: 1 }, { value: 'new', count: 2 }]);
        assert.equal(matchesSearch(['Array parser crashes', 'QF-alqaab'], 'parser qf'), true);
        assert.equal(matchesSearch(['Array parser'], 'parser cache'), false);
        assert.equal(matchesSearch([undefined], ''), true);
        // Batched loading.
        let running = 0;
        let peak = 0;
        const loads: string[] = [];
        let clock = 0;
        const loader = new BatchedLoader<string>({
            batchSize: 2, ttlMs: 1000, now: () => clock,
            load: async (k) => {
                running++; peak = Math.max(peak, running); loads.push(k);
                await new Promise((r) => setTimeout(r, 5));
                running--;
                if (k === 'bad') { throw new Error('404 Not Found'); }
                return `v:${k}`;
            },
        });
        const parts: string[][] = [];
        const r1 = await loader.loadAll(['a', 'b', 'bad', 'c', 'a'], (part) => parts.push([...part.values.map((v) => v.key), ...part.greyed.map((g) => `!${g.key}`)]));
        assert.equal(peak, 2, 'at most two at a time');
        assert.deepEqual(parts, [['a', 'b'], ['c', '!bad']], 'each batch heard as it arrives');
        assert.deepEqual(r1.values.map((v) => [v.key, v.value, v.cached]), [['a', 'v:a', false], ['b', 'v:b', false], ['c', 'v:c', false]], 'in the keys\' order, each once');
        assert.deepEqual(r1.greyed, [{ key: 'bad', error: '404 Not Found' }], 'the failure greyed, the others went on');
        const r2 = await loader.loadAll(['a', 'bad', 'd']);
        assert.deepEqual(loads, ['a', 'b', 'bad', 'c', 'd'], 'cached values and failures are not loaded again');
        assert.deepEqual([r2.values.map((v) => `${v.key}:${v.cached}`), r2.greyed.map((g) => g.key)], [['a:true', 'd:false'], ['bad']]);
        clock = 2000;
        await loader.loadAll(['a']);
        assert.equal(loads[loads.length - 1], 'a', 'past its time it is loaded again');
        loader.clear();
        await loader.loadAll(['bad']);
        assert.equal(loads.filter((k) => k === 'bad').length, 2, 'clear forgets the failure too');
    });

    test('IV-6: the Issue flow section', () => {
        const reading = issueFlowSectionHtml(undefined);
        assert.match(reading, /data-section="issueFlow"/);
        assert.match(reading, /Reading the quests' incoming repositories/);
        const intake = incomingRepositories([{ quest: 'q1', projects: ['APP'] }, { quest: 'q2', projects: [], add: ['o/app'] }, { quest: 'q3', projects: [], add: ['o/rep'] }], [{ path: 'a', url: 'git@github.com:o/app.git', projects: ['APP'] }]);
        const html = issueFlowSectionHtml({ intake, testRepository: 'al-the-bear/tom_tests', testsClone: '../tom_tests', settingsFile: '/w/buildkit_master.yaml', at: '2026-12-17T20:00:00.000Z' });
        assert.match(html, /<td>q3<\/td><td>o\/rep<\/td>/);
        assert.match(html, /<td>q1<\/td><td><span class="sp-muted">none<\/span>/);
        assert.match(html, /Claimed by two quests[^<]*<code>issue_intake\.exclude<\/code>[^:]*: o\/app \(q1, q2\)/);
        assert.match(html, /not looked for yet/);
        assert.match(html, /Global test repository: <code>al-the-bear\/tom_tests<\/code>, its clone <code>\.\.\/tom_tests<\/code>/);
        for (const a of ['readIssueFlow', 'findUnownedRepos', 'editIssuekitSettings']) { assert.match(html, new RegExp(`data-status-action="${a}"`)); }
        assert.doesNotMatch(html, /coordination/i, 'it names no coordination quest');
        const found = issueFlowSectionHtml({ intake, unowned: ['o/stray'], unreadable: ['o/locked'] });
        assert.match(found, /Unowned — open reports, no quest takes them in: o\/stray <span class="sp-muted">\(not readable: o\/locked\)/);
        assert.match(issueFlowSectionHtml({ intake, unowned: [] }), /No unowned repository holds open reports/);
        assert.match(issueFlowSectionHtml({ error: 'buildkit failed' }), /could not be read: buildkit failed/);
        assert.match(issueFlowSectionHtml({}), /editIssuekitSettings"[^>]*disabled/, 'no buildkit_master.yaml: nothing to edit');
    });
});
