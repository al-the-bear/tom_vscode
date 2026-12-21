/**
 * RELEASE EXPLORER's page (media/releaseExplorer/main.js) in a JSDOM running the real script, fed pages built by the
 * real model (utils/releaseExplorerModel.ts) from a stubbed release view; the host is the posted messages.
 *
 *   RED-1 every section from a fixture: the header (facts, light, step bar with the gates passed and linked, buttons),
 *         the change set (trace strip from the last trace result, level marks), dependencies per provider (at risk
 *         marked, the double check's findings), synchronization points (verdicts), the release todos board (quests ×
 *         phases, a member of another quest marked, a phase hold with Proceed anyway), defects, owed take-ins and
 *         replays, change reports, the line strip
 *   RED-2 each button posts its action with its data; a change item's row posts `trace`; answers and traces shown
 *   RED-3 a PRM that cannot be read: the header with the error light and the findings, no section from the PRM
 *   RED-4 a release not on this machine: the missing repository named, the sections from the todo files only
 *   RED-5 the release todo's actions on the board (collab_execution 10_cex4): before it is queued Edit and Queue on a
 *         release phase todo, no Replan; once queued read-only — Replan, Pause, Resume, Abort release todo, no Queue,
 *         no Edit; Open release run; partner rows per partner quest with the record's status, *placed* while the
 *         partner's quest master has not taken it; each button posts its action
 *   RED-6 the sections of the plan's FEATURE EXPLORER (collab_execution 10_cex6): the header's state, ways, review
 *         setting and next heartbeat; Needs attention with its actions; a member's card (progress, mode, review,
 *         repositories) opening to its todos with resources and claim; where each quest stands and what ends a
 *         column; the dependency graph's edges and Mermaid source; resources with an overlap; activity with filters
 *   RED-7 the line strip (release_cycles 10_rcy9): this release's line and its neighbours drawn by the shared release
 *         lines drawing, the release marked, its take-in from the other line; *Release lines* posts openLines
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { buildExplorerPage } from '../releaseExplorerModel';
import { fullRelease, input, model, product } from './_releaseViewStub';
import { extrasInput } from './_releaseExplorerExtrasFixture';
import { buildReleaseLines } from '../releaseLines';
import { LINES_NOW, linesScenario } from './_releaseLinesFixture';

const ROOT = join(__dirname, '..', '..', '..');
const asset = (file: string): string => readFileSync(join(ROOT, 'media', 'releaseExplorer', file), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(): { w: Win; posted: Array<Record<string, unknown>> } {
    const body = asset('index.html').split('<body>')[1].split('<script')[0];
    const dom = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    const posted: Array<Record<string, unknown>> = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))) });
    w.eval(readFileSync(join(ROOT, 'media', 'shared', 'releaseLinesDraw.js'), 'utf-8'));
    w.eval(asset('main.js'));
    return { w, posted };
}
const send = (w: Win, data: Record<string, unknown>): void => { w.dispatchEvent(new w.MessageEvent('message', { data: JSON.parse(JSON.stringify(data)) })); };
const q = (w: Win, sel: string): Win => w.document.querySelector(sel);
const all = (w: Win, sel: string): Win[] => [...w.document.querySelectorAll(sel)];
const text = (el: Win): string => el.textContent.replace(/\s+/g, ' ').trim();

describe('RELEASE EXPLORER page', () => {
    test('RED-1: every section', () => {
        const { w, posted } = setup();
        assert.deepEqual(posted, [{ type: 'ready' }]);
        send(w, { type: 'page', page: buildExplorerPage(input()) });
        assert.match(text(q(w, '#header h1')), /The App app@1\.5\.0\s*● waiting/);
        assert.equal(text(q(w, '#header .facts')), 'kind minor · line 1.x · base 1.4.0 · inWork · at phase3 › review');
        assert.match(text(q(w, '#header .risk')), /at risk: dependency DEP-1/);
        assert.deepEqual(all(w, '.step').map((s: Win) => [s.dataset.step, s.className]), [
            ['phase2/deepening', 'step passed'], ['phase2/gate2', 'step passed gate'], ['phase3/review', 'step current'], ['phase3/gate3', 'step pending gate'],
        ]);
        assert.equal(q(w, '.step[data-step="phase2/gate2"] button.report').dataset.file, '/r/phase2/gate2.result.md', 'a passed gate linked to its report');
        assert.deepEqual(all(w, '#header .actions button').map(text), ['Open run', 'Open PRM', 'Open folder', 'Release notes', 'Release view', 'Refresh'], 'the release notes and view (10_rcy12)');

        const rows = all(w, '#changeSet tr.item');
        assert.deepEqual(rows.map((r: Win) => r.dataset.item), ['CHI-ITEM-1', 'CHI-ITEM-2']);
        assert.deepEqual([...rows[0].querySelectorAll('.mark')].map((m: Win) => m.className.replace('mark ', '')), ['yes', 'yes', 'no', 'notApplicable', 'notApplicable']);
        assert.equal(text(rows[0].children[3]), 'issue');
        assert.equal(text(rows[1].children[6]), 'ciNoTodo', 'the level mark from the double check');

        assert.equal(text(q(w, '#dependencies h3')), 'Core internalTomSpecs');
        assert.ok(q(w, 'tr.dep[data-dep="DEP-1"]').classList.contains('risk'));
        assert.match(text(q(w, 'tr.dep[data-dep="DEP-1"]')), /phase4.*core@2\.4\.0/);
        assert.match(text(q(w, '#dependencies')), /dep-check at 2026-12-15T09:00:00Z: 1 finding\(s\)/);

        assert.deepEqual(all(w, '#syncPoints li').map(text), ['SHSEC-SHAR-1: equal', 'SHSEC-SHAR-2: conflict']);
        assert.deepEqual(all(w, '#board th').map(text), ['Quest', 'phase3 group Queue'], 'not queued yet: Queue (10_cex4)');
        assert.deepEqual(all(w, '#board tr').slice(1).map((r: Win) => text(r.children[0])), ['q', 'core']);
        assert.ok(q(w, '.cell[data-cell="ph3|core"] .member.other'), 'a member of another quest marked');
        assert.equal(q(w, '#board button.proceedAnyway').dataset.id, 'item7');
        assert.match(text(q(w, '.defect')), /CHI-ITEM-2 A fix Run red-green\s*root cause f2MissingCriterion · clarifications FACRIT-ITEM-3 · red fail @ abcdef12 \(2026-12-10\) · green pass @ 1234abcd · escape note: the import path/);
        assert.deepEqual(all(w, '.owe button').map(text), ['Take in', 'Replay'], 'up to the end of Phase 3 a take-in is offered');
        assert.deepEqual(all(w, '#reports button').map(text), ['round-1']);
        assert.match(text(q(w, '#line')), /line 1\.x/);
    });

    test('RED-2: the buttons post their actions', () => {
        const { w, posted } = setup();
        const early = fullRelease();
        early.releaseTodo!.process!.phase = 'phase2';
        early.releaseTodo!.process!.step = 'deepening';
        send(w, { type: 'page', page: buildExplorerPage(input(early)) });
        posted.length = 0;
        for (const sel of ['button.openRun', 'button.openPrm', 'button.openFolder', 'button.refresh', 'button.releaseNotes', 'button.releaseView', 'button.sync', 'button.checkDeps', 'button.checkSync', 'button.proceedAnyway', 'button.redGreen', 'button.takeIn', 'button.replay', '#reports button.report', '.step button.report', 'button.openTodos']) {
            q(w, sel).click();
        }
        q(w, 'tr.item[data-item="CHI-ITEM-1"] td').click();
        assert.deepEqual(posted, [
            { type: 'openRun' }, { type: 'openPrm' }, { type: 'openFolder' }, { type: 'refresh' }, { type: 'releaseNotes' }, { type: 'releaseView' }, { type: 'sync' }, { type: 'checkDeps' },
            { type: 'checkSync', point: 'SYNPOI-SYNC-1' }, { type: 'proceedAnyway', id: 'item7' }, { type: 'redGreen', item: 'CHI-ITEM-2' },
            { type: 'takeIn', from: 'app@1.3.1' }, { type: 'replay', from: 'app@1.3.1' },
            { type: 'openReport', file: '/r/phase3/round-1.change-report.md' }, { type: 'openReport', file: '/r/phase2/gate2.result.md' }, { type: 'openTodos' },
            { type: 'trace', item: 'CHI-ITEM-1' },
        ]);
        send(w, { type: 'answer', action: 'Sync dependencies', ok: false, text: 'refused' });
        assert.equal(text(q(w, '.answer.bad')), 'Sync dependencies: refused');
        send(w, { type: 'trace', item: 'CHI-ITEM-1', text: '{"sections": 1}' });
        assert.equal(text(q(w, '.trace')), '{"sections": 1}');
        const late = fullRelease();
        late.releaseTodo!.process!.phase = 'phase4';
        assert.equal(buildExplorerPage(input(late)).owed![0].takeIn, false, 'past Phase 3 only the replay');
    });

    test('RED-3: a PRM that cannot be read', () => {
        const { w } = setup();
        const bad = model('1.5.0', { status: 'inWork', light: 'error', prm: undefined, prmError: { message: 'does not validate (1 finding)', findings: [{ code: 'enumValueUnknown', path: 'PRM/release/content', message: 'weird' }] } });
        send(w, { type: 'page', page: buildExplorerPage(input(bad)) });
        assert.match(text(q(w, '#header h1')), /● error/);
        assert.match(text(q(w, '.prmError')), /does not validate \(1 finding\)\s*enumValueUnknown PRM\/release\/content weird/);
        for (const id of ['changeSet', 'dependencies', 'syncPoints', 'defects', 'owed']) { assert.equal(q(w, `#${id}`), null, `no ${id}`); }
        assert.ok(q(w, '#board') && q(w, '#reports'), 'the sections not built from the PRM stay');
    });

    test('RED-4: a release not on this machine', () => {
        const { w } = setup();
        const away = model('2.0.0', { status: 'inWork', folder: undefined, prm: undefined, marks: ['notOnThisMachine', 'prmUnavailable'], phaseTodos: fullRelease().phaseTodos, releaseTodo: fullRelease().releaseTodo });
        send(w, { type: 'page', page: buildExplorerPage(input(away, { product: product({ name: 'The App', repository: 'app_repo', marks: ['notOnThisMachine'] }) })) });
        assert.match(text(q(w, '.notHere')), /the repository app_repo is not cloned here/);
        assert.deepEqual(all(w, '#header .actions button').map(text), ['Open run', 'Refresh'], 'no PRM, no folder');
        assert.equal(q(w, '#changeSet'), null);
        assert.equal(all(w, '#board .member').length, 2, 'the release todos from the todo files');
    });

    test('RED-5: the release todo\'s actions and the partner members', () => {
        const placements = [
            { member: 'm1', partner: 'webwork', release: 'app@1.5.0', state: 'placed' },
            { member: 'm1', partner: 'uam', release: 'app@1.5.0', state: 'queued' },
            { member: 'm1', partner: 'old', release: 'app@1.5.0', state: 'ended' },
            { member: 'm1', partner: 'other', release: 'app@1.4.0', state: 'queued' },
        ];
        const { w, posted } = setup();
        send(w, { type: 'page', page: buildExplorerPage(input(fullRelease(), { placements })) });
        const actions = (): string[] => all(w, '.rt-actions button').map(text);
        assert.deepEqual(actions(), ['Edit', 'Open release run'], 'before it is queued: editable');
        assert.match(text(q(w, '.rt-actions')), /release todo rel1 group/);
        assert.deepEqual(all(w, '#board th button.queuePhase').map((b: Win) => b.dataset.id), ['ph3']);
        assert.deepEqual(all(w, '.partner').map((p: Win) => p.dataset.quest), ['uam', 'webwork'], 'ended and other releases\' placements left out');
        assert.match(text(q(w, '.partner[data-quest="webwork"]')), /^webwork Own work in-progress placed$/);
        assert.match(text(q(w, '.partner[data-quest="uam"]')), /^uam Own work in-progress$/, 'taken by the partner: no mark');
        posted.length = 0;
        for (const sel of ['button.editTodos', 'button.queuePhase', 'button.openReleaseRun']) { q(w, sel).click(); }
        assert.deepEqual(posted, [{ type: 'editTodos' }, { type: 'queuePhase', id: 'ph3' }, { type: 'openReleaseRun' }]);

        const running = fullRelease();
        running.phaseTodos[0].status = 'in-progress';
        send(w, { type: 'page', page: buildExplorerPage(input(running)) });
        assert.deepEqual(actions(), ['Replan', 'Pause', 'Resume', 'Abort release todo', 'Open release run'], 'queued: read-only but for Replan');
        assert.equal(q(w, '#board button.queuePhase'), null);
        assert.equal(q(w, '.partner'), null, 'no placements: no partner rows');
        posted.length = 0;
        for (const sel of ['button.replan', 'button.pause', 'button.resume', 'button.abort']) { q(w, sel).click(); }
        assert.deepEqual(posted, [{ type: 'replan' }, { type: 'pause' }, { type: 'resume' }, { type: 'abort' }]);
        const done = fullRelease();
        done.releaseTodo!.status = 'completed';
        const page = buildExplorerPage(input(done));
        assert.deepEqual([page.board.releaseTodo?.editable, page.board.phases[0].queueable], [false, false], 'a completed release todo is neither edited nor queued');
    });

    test('RED-6: the sections of the plan\'s FEATURE EXPLORER', () => {
        const { w, posted } = setup();
        send(w, { type: 'page', page: buildExplorerPage(input(fullRelease(), { extras: extrasInput() })) });
        assert.equal(text(q(w, '.state-line')), 'Phase 2 of 2 running · 1 of 3 groups done');
        assert.equal(text(q(w, '.ways')), 'phase2: manual · phase3: process tom_specs_phase');
        assert.equal(text(q(w, '.review-line')), 'review: on, from the release todo');
        assert.equal(text(q(w, '.heartbeat')), 'next heartbeat 2026-12-17T09:00:00.000Z');
        // Needs attention, before the other sections, each with its actions.
        assert.ok(q(w, '#attention').compareDocumentPosition(q(w, '#changeSet')) & w.Node.DOCUMENT_POSITION_FOLLOWING);
        assert.deepEqual(all(w, '.attention').map((a: Win) => a.dataset.kind), ['failed item', 'waiting for leases', 'review failed three times', 'merge conflict', 'stale lease', 'hand change', 'open ask']);
        posted.length = 0;
        for (const b of all(w, '#attention button')) { b.click(); }
        assert.deepEqual(posted, [
            { type: 'retryItem', id: 'gi7' }, { type: 'cancelGroup', id: 'gi7' }, { type: 'abort' }, { type: 'proceedLeases', id: 'gi8' },
            { type: 'openLeases' }, { type: 'openTodos' }, { type: 'openAsk', id: 'ask1' },
        ]);
        // The card of a member, opening to its todos.
        const card = q(w, '.member[data-ref="q/m1"]');
        assert.equal(text(card.querySelector('.card-facts')), '1/2 done · mode releasebranch-strict (release-todo rel1) · review no verdict yet · app');
        assert.equal(text(card.querySelector('summary')), '2 todos');
        assert.match(text(card.querySelector('li[data-ref="q/t2"]')), /^Second in-progress git:\/\/github\.com\/me\/app#lib\/ held by q\/rel-app-1_5_0\/t2$/);
        // Where each quest stands, what ends the column.
        assert.equal(text(q(w, '#board th[data-phase="ph3"] .column-end')), 'hold: waits for core/c1');
        assert.deepEqual(all(w, '#board .standing').map(text), ['process item sending at phase3/review', 'in its own window']);
        // The graph: its edges always, the Mermaid source while Mermaid is not loaded.
        assert.deepEqual(all(w, '#graph .edge').map((e: Win) => e.className), ['edge against cross'], 'the board\'s one phase: m1 needs core\'s c1, in the same phase');
        assert.match(text(q(w, '#graph .mermaid-source')), /^flowchart LR/);
        // Resources, an overlap marked; activity with its filters.
        assert.deepEqual(all(w, '#resources tr.resource').map((r: Win) => [r.dataset.resource, r.classList.contains('overlap')]), [
            ['git://github.com/me/app#lib/', true], ['git://github.com/me/app#lib/a.dart', true], ['git://github.com/me/web', false],
        ]);
        assert.deepEqual(all(w, '.activity-entry').map((e: Win) => e.dataset.kind), ['todo', 'notify', 'branch']);
        const kind = q(w, '#actkind');
        kind.value = 'branch';
        kind.dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.deepEqual(all(w, '.activity-entry').map((e: Win) => e.dataset.kind), ['branch'], 'filtered by kind');
        // Without the extras the sections are left out.
        send(w, { type: 'page', page: buildExplorerPage(input()) });
        for (const id of ['attention', 'graph', 'resources', 'activity']) { assert.equal(q(w, `#${id}`), null, id); }
    });

    test('RED-7: the line strip', () => {
        const { w, posted } = setup();
        const lines = buildReleaseLines(linesScenario(), 'app@q', { now: LINES_NOW })!;
        send(w, { type: 'page', page: buildExplorerPage(input(linesScenario().products[0].inWork[0], { lines })) });
        assert.match(text(q(w, '#line .strip-bar')), /line 1\.x/);
        assert.deepEqual(all(w, '#line g.point').map((g: Win) => g.dataset.ref), ['app@1.1.0', 'app@1.2.0', 'app@1.3.0', 'app@1.0.1']);
        assert.ok(q(w, '#line g.point[data-ref="app@1.2.0"]').classList.contains('current'));
        assert.ok(q(w, '#line g.point[data-ref="app@1.2.0"] rect.bar'), 'in work: a bar');
        assert.deepEqual(all(w, '#line path.arrow').map((p: Win) => p.getAttribute('class')), ['arrow kind-takeIn']);
        q(w, '#line button.openLines').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        assert.deepEqual(posted.at(-1), { type: 'openLines' });
        send(w, { type: 'page', page: buildExplorerPage(input()) });
        assert.equal(q(w, '#line svg'), null, 'no lines: the line only');
    });
});
