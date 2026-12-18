/**
 * The @TOM RELEASE views' state (release_cycles 10_rcy6; utils/releaseSidebarModel.ts) from a stubbed release view.
 *
 *   RSM-1 a release in work: RELEASE's header (product, version, kind, line, base, light), the step bar with the
 *         position, the gates passed and pending; CHANGE SET's rows with their trace strip and its time; DEPENDENCIES
 *         per provider (`<product>@<quest>`, kind) with needed-by, provider release, at risk, and the double check's
 *         findings with their time; RELEASE TODOS in compact form (phases with their groups, todos counted)
 *   RSM-2 no release selected: "No release selected" and the releases in work of the selected product to pick, else of
 *         every product; nothing in work said
 *   RSM-3 no products: "No products"; no release view (no Tom root): said
 *   RSM-4 not on this machine: the header names the missing repository, CHANGE SET and DEPENDENCIES say why they have
 *         no rows; an unreadable PRM: the error light and the reader's message
 *   RSM-5 a selected release the view does not hold: named, the releases in work to pick
 *   RSM-6 RELEASE TODOS: the compact tree (nested groups counted into their group, another quest's group marked, the
 *         phases without a release phase todo); no release todo: the reason
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { buildSidebarState, compactTodos, RELEASE_SIDEBAR_VIEW_IDS, type SidebarInput } from '../releaseSidebarModel.js';
import { fullRelease, model, product, stubAnswer } from './_releaseViewStub.js';
import { fixtureTree } from './_releaseTodosFixture.js';
import type { ReleaseViewAnswer } from '../releaseView.js';

const PHASES = [{ id: 'phase2', steps: ['deepening', 'gate2'] }, { id: 'phase3', steps: ['review', 'gate3'] }];
const SELECTED = { product: { ref: 'app@q', product: 'app', quest: 'q' }, release: { ref: 'app@1.5.0', product: 'app', quest: 'q', version: '1.5.0' } };

function answerWith(release = fullRelease()): ReleaseViewAnswer {
    const r = { ...release, prm: release.prm && { ...release.prm, providers: [{ id: 'PRV-PROV-1', name: 'core', kind: 'internalTomSpecs', quest: 'core' }] } };
    return { stamp: 's', products: [product({ inWork: [r], repository: 'products_repo' })], unknownProducts: [] };
}

function inputOf(o: Partial<SidebarInput> = {}): SidebarInput {
    return { answer: answerWith(), selection: SELECTED, phases: PHASES, gateReports: {}, windowQuest: 'q', todos: fixtureTree().tree, ...o };
}

describe('the @TOM RELEASE views\' state (10_rcy6)', () => {
    test('RSM-1: a release in work', () => {
        assert.deepEqual(Object.values(RELEASE_SIDEBAR_VIEW_IDS), ['tomAi.release', 'tomAi.releaseChangeSet', 'tomAi.releaseDependencies', 'tomAi.releaseTodosView']);
        const s = buildSidebarState('release', inputOf());
        assert.equal(s.empty, undefined);
        const r = s.release!;
        assert.deepEqual([r.ref, r.quest, r.header.product, r.header.version, r.header.kind, r.header.line, r.header.base, r.header.light, r.header.lightLabel],
            ['app@1.5.0', 'q', 'app', '1.5.0', 'minor', '1.x', '1.4.0', 'waiting', 'waiting']);
        assert.deepEqual(r.header.steps.map((st) => `${st.phase}/${st.step}:${st.state}${st.gate ? ':gate' : ''}`),
            ['phase2/deepening:passed', 'phase2/gate2:passed:gate', 'phase3/review:current', 'phase3/gate3:pending:gate']);
        assert.equal(r.header.position, 'phase3 › review');
        assert.deepEqual(r.gates, { passed: ['phase2 › gate2'], pending: ['phase3 › gate3'] });
        assert.equal(r.hasReleaseTodo, true);
        assert.equal(r.unavailable, undefined);
        // CHANGE SET.
        assert.deepEqual(r.changeSet!.map((c) => [c.id, c.title, c.category, c.status]), [['CHI-ITEM-1', 'Tenant export', 'cFeature', 'specified'], ['CHI-ITEM-2', 'A fix', 'fDefect', 'taken']]);
        assert.deepEqual(r.changeSet![0].trace, { specified: 'yes', codeSpecs: 'yes', test: 'no', implemented: 'notApplicable', verified: 'notApplicable' });
        assert.equal(r.changeSet![0].traceAt, '2026-12-16T10:00:00Z');
        assert.equal(r.changeSet![1].traceAt, undefined, 'no trace for the second item');
        // DEPENDENCIES.
        const pv = r.dependencies!.providers[0];
        assert.deepEqual([pv.id, pv.ref, pv.kind], ['PRV-PROV-1', 'core@core', 'internalTomSpecs']);
        assert.deepEqual(pv.changes[0], { id: 'DEP-1', title: 'Export API', status: 'in-progress', state: '', byContract: 'phase4', byImplementation: '', providerRelease: 'core@2.4.0', atRisk: true });
        assert.deepEqual(r.dependencies!.findings, [{ check: 'dep-check', at: '2026-12-15T09:00:00Z', count: 1 }]);
        // RELEASE TODOS.
        const t = r.todos as Extract<typeof r.todos, { phases: unknown }>;
        assert.equal(t.root.key, 'q/rel');
        assert.deepEqual(t.phases.map((p) => p.key), ['q/ph1', 'q/ph2', 'q/ph3']);
        // Every view reads the same state; only `mode` differs.
        assert.deepEqual(buildSidebarState('changeSet', inputOf()).release, r);
        assert.equal(buildSidebarState('todos', inputOf()).mode, 'todos');
    });

    test('RSM-2: no release selected', () => {
        const answer = stubAnswer();
        const s = buildSidebarState('release', inputOf({ answer, selection: { product: { ref: 'app@q', product: 'app', quest: 'q' } } }));
        assert.equal(s.release, undefined);
        assert.equal(s.empty!.kind, 'noRelease');
        assert.match(s.empty!.text, /^No release selected\. Pick a release in work of app@q:/);
        assert.deepEqual(s.empty!.picks, [{ ref: 'app@1.5.0', quest: 'q', light: 'needsYou', lightLabel: 'needs you', position: 'phase3 › review' }]);
        // No product selected: the releases in work of every product.
        const all = buildSidebarState('changeSet', inputOf({ answer, selection: {} }));
        assert.deepEqual(all.empty!.picks.map((p) => p.ref), ['app@1.5.0', 'away@2.0.0']);
        // Nothing in work.
        const idle = buildSidebarState('todos', inputOf({ answer: { stamp: 's', products: [product()], unknownProducts: [] }, selection: { product: { ref: 'app@q', product: 'app', quest: 'q' } } }));
        assert.equal(idle.empty!.text, 'No release selected, and no release of app@q is in work.');
        assert.deepEqual(idle.empty!.picks, []);
    });

    test('RSM-3: no products, no release view', () => {
        const none = buildSidebarState('dependencies', inputOf({ answer: { stamp: 's', products: [], unknownProducts: [] }, selection: {} }));
        assert.deepEqual(none.empty, { kind: 'noProducts', text: 'No products: no quest of this workspace records one.', picks: [] });
        const noRoot = buildSidebarState('release', inputOf({ answer: undefined, selection: {} }));
        assert.equal(noRoot.empty!.kind, 'noRoot');
    });

    test('RSM-4: not on this machine, an unreadable PRM', () => {
        const away = model('2.0.0', { status: 'inWork', folder: undefined, prm: undefined, marks: ['notOnThisMachine', 'prmUnavailable'] });
        const s = buildSidebarState('changeSet', inputOf({ answer: { stamp: 's', products: [product({ inWork: [away], repository: 'app_repo', marks: ['notOnThisMachine'] })], unknownProducts: [] },
            selection: { ...SELECTED, release: { ...SELECTED.release, ref: 'app@2.0.0', version: '2.0.0' } } }));
        const r = s.release!;
        assert.equal(r.header.notOnThisMachine, 'app_repo');
        assert.deepEqual(r.header.marks, ['notOnThisMachine', 'prmUnavailable']);
        assert.equal(r.changeSet, undefined);
        assert.equal(r.dependencies, undefined);
        assert.equal(r.unavailable, 'Not on this machine: app_repo is not cloned here.');
        assert.deepEqual([r.header.buttons.openPrm, r.header.buttons.openFolder], [false, false]);
        // An unreadable PRM: the error light and the reader's message.
        const broken = model('1.5.0', { status: 'inWork', light: 'error', prm: undefined, prmError: { message: 'line 3: bad indentation', findings: [] } });
        const e = buildSidebarState('release', inputOf({ answer: { stamp: 's', products: [product({ inWork: [broken] })], unknownProducts: [] } })).release!;
        assert.deepEqual([e.header.light, e.header.lightLabel, e.header.error?.message], ['error', 'error', 'line 3: bad indentation']);
        assert.equal(e.unavailable, 'The release document (PRM) cannot be read: line 3: bad indentation');
    });

    test('RSM-5: a selected release the view does not hold', () => {
        const s = buildSidebarState('release', inputOf({ selection: { ...SELECTED, release: { ...SELECTED.release, ref: 'app@9.9.9', version: '9.9.9' } } }));
        assert.equal(s.empty!.kind, 'missing');
        assert.match(s.empty!.text, /app@9\.9\.9 \(quest q\) is not in the release view/);
        assert.deepEqual(s.empty!.picks.map((p) => p.ref), ['app@1.5.0']);
    });

    test('RSM-6: RELEASE TODOS in compact form', () => {
        const c = compactTodos(fixtureTree().tree);
        assert.deepEqual(c.root, { key: 'q/rel', title: 'Specification of App 1.5.0', status: 'group' });
        assert.deepEqual(c.phases.map((p) => [p.key, p.releasePhase, p.status, p.todos, p.done]), [['q/ph1', 'phase1', 'completed', 2, 2], ['q/ph2', 'phase2', 'group', 2, 0], ['q/ph3', 'phase3', 'group', 2, 0]]);
        assert.deepEqual(c.phases[0].groups, [{ key: 'q/g1', id: 'g1', title: 'Group one', status: 'completed', todos: 2, done: 2 }], 'the nested group\'s todo counted into its group');
        assert.deepEqual(c.phases[1].groups.map((g) => [g.key, g.otherQuest ?? '', g.todos]), [['q/g2', '', 1], ['q/cgp', 'core', 1]]);
        assert.deepEqual(c.phases[2].groups, [], 'todos directly under a phase are counted, not listed');
        assert.deepEqual(c.missingPhases, ['phase4']);
        const none = buildSidebarState('todos', inputOf({ todos: { error: 'app@1.5.0 has no release todo in quest q yet' } })).release!;
        assert.deepEqual(none.todos, { error: 'app@1.5.0 has no release todo in quest q yet' });
    });
});
