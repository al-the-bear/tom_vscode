/**
 * The @TOM PRODUCT views' state (release_cycles 10_rcy7; utils/productSidebarModel.ts) and the issue views' product scope
 * (services/issueViews.ts `scopeIssueRows`).
 *
 *   PSM-1 PRODUCT with two products: the picker (the selected one marked), the product's name, description, ref, folder,
 *         projects; its releases in work (light, position), planned, the last released with the count of the others;
 *         the buttons whose commands come later follow their command
 *   PSM-2 PRODUCT with one product, no selection, no products, no quest; a product folder not on this machine
 *   PSM-3 CANDIDATES: sections by candidate status (proposed, accepted, others after) grouped by category in order, each
 *         stage group and the deferred group folded with its title; each row's category, source badge (own, request,
 *         issue, feature), blocked mark, the release whose change set holds it, problems
 *   PSM-4 CANDIDATES without a candidates group: "No candidates yet"; a refusal: its text; "no products"
 *   PSM-5 the issue views' product scope: the selected product's rows and how many others; Whole quest; no products and
 *         no selection show the whole quest
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { buildCandidatesState, buildProductState, PRODUCT_SIDEBAR_VIEW_IDS, type CandidateInput, type SidebarProductRecord } from '../productSidebarModel.js';
import { scopeIssueRows } from '../../services/issueViews.js';
import { model, product } from './_releaseViewStub.js';

const PRODUCTS: SidebarProductRecord[] = [
    { id: 'app', name: 'The App', description: 'The customer app.', folder: 'products/app', projects: ['app_client', 'app_server'] },
    { id: 'core', name: 'Core', projects: [] },
];
const COMMANDS = { startRelease: false, releaseLines: true };

function appView() {
    const inWork = model('1.5.0', {
        status: 'inWork', light: 'needsYou',
        releaseTodo: { id: 'rel1', title: 'App 1.5.0', status: 'group', process: { process: 'tom_specs', run: 'rel-app-1_5_0', phase: 'phase3', phaseIteration: 1, step: 'review', stepIteration: 1, completed: false, decision: false, gatesPassed: [], variables: {} } },
    });
    return product({ inWork: [inWork], planned: [model('1.6.0', { status: 'planned', light: 'waiting' })], released: [model('1.4.0')], releasedTotal: 4 });
}

const candidate = (o: Partial<CandidateInput> & { member: string }): CandidateInput => ({ holder: 'q/cand', holderKind: 'candidates', flow: 'accepted', ...o });

describe('the @TOM PRODUCT views\' state (10_rcy7)', () => {
    test('PSM-1: PRODUCT with two products', () => {
        assert.deepEqual(PRODUCT_SIDEBAR_VIEW_IDS, { product: 'tomAi.product', candidates: 'tomAi.productCandidates' });
        const s = buildProductState({ quest: 'q', products: PRODUCTS, selected: 'app', view: appView(), commands: COMMANDS });
        assert.deepEqual(s.picker, [{ ref: 'app@q', name: 'The App', selected: true }, { ref: 'core@q', name: 'Core', selected: false }]);
        assert.equal(s.empty, undefined);
        const p = s.product!;
        assert.deepEqual([p.ref, p.name, p.description, p.folder, p.projects], ['app@q', 'The App', 'The customer app.', 'products/app', ['app_client', 'app_server']]);
        assert.equal(p.notOnThisMachine, undefined);
        assert.deepEqual(p.inWork, [{ ref: 'app@1.5.0', quest: 'q', version: '1.5.0', status: 'inWork', light: 'needsYou', lightLabel: 'needs you', position: 'phase3 › review', kind: 'minor' }]);
        assert.deepEqual(p.planned.map((r) => [r.ref, r.light]), [['app@1.6.0', 'waiting']]);
        assert.deepEqual([p.lastReleased?.ref, p.releasedTotal], ['app@1.4.0', 4]);
        assert.deepEqual(s.buttons, { startRelease: false, releaseLines: true });
    });

    test('PSM-2: one product, no selection, no products, no quest, not on this machine', () => {
        const one = buildProductState({ quest: 'q', products: [PRODUCTS[1]], selected: 'core', view: product({ ref: 'core@q', product: 'core' }), commands: COMMANDS });
        assert.deepEqual(one.picker, [{ ref: 'core@q', name: 'Core', selected: true }]);
        assert.deepEqual([one.product!.inWork, one.product!.planned, one.product!.lastReleased], [[], [], undefined]);
        const none = buildProductState({ quest: 'q', products: PRODUCTS, commands: COMMANDS });
        assert.equal(none.empty!.kind, 'noSelection');
        assert.equal(none.picker.length, 2, 'the picker is there to pick one');
        assert.equal(buildProductState({ quest: 'q', products: [], commands: COMMANDS }).empty!.text, 'No products: this quest records none (PRODUCT MANAGEMENT adds one).');
        assert.equal(buildProductState({ quest: '', products: [], commands: COMMANDS }).empty!.kind, 'noQuest');
        const away = buildProductState({ quest: 'q', products: PRODUCTS, selected: 'app', view: product({ marks: ['notOnThisMachine'], repository: 'app_repo' }), commands: COMMANDS });
        assert.equal(away.product!.notOnThisMachine, 'app_repo');
    });

    test('PSM-3: CANDIDATES grouped', () => {
        const s = buildCandidatesState({
            quest: 'q', products: PRODUCTS, selected: 'app',
            listed: { ok: true, group: 'cand', candidates: [
                candidate({ member: 'q/t1', record: 'q/t1', title: 'Own work', category: 'B' }),
                candidate({ member: 'q/t2', record: 'q/t2', title: 'A fix', category: 'D', holder: 'q/cs', holderKind: 'change_set', release: 'app@1.5.0' }),
                candidate({ member: 'q/t3', record: 'q/t3', title: 'From core', category: 'A', flow: 'proposed', variables: { requesterQuest: 'core', requesterRelease: 'core@2.0.0' } }),
                candidate({ member: 'q/t4', record: 'q/t4', title: 'Login fails', category: 'F', flow: 'proposed', issue: true, variables: { source: 'issue:APP-alqaab' } }),
                candidate({ member: 'q/t5', record: 'q/t5', title: 'Blocked feature', category: 'C', holder: 'q/stage1', holderKind: 'stage', blockedBy: ['DEP-1'] }),
                candidate({ member: 'q/t6', record: 'q/t6', title: 'Later', category: 'C', holder: 'q/deferred', holderKind: 'deferred' }),
                candidate({ member: 'q/gone', title: undefined, flow: 'refused', problems: ['refDeleted'] }),
            ] },
            holderTitle: (h) => ({ 'q/stage1': 'Stage 1: foundation', 'q/deferred': 'Deferred features' } as Record<string, string>)[h],
        });
        assert.deepEqual([s.product, s.group], [{ ref: 'app@q', name: 'The App' }, 'cand']);
        assert.deepEqual(s.sections.map((x) => [x.key, x.title, x.folded, x.count]), [
            ['flow:proposed', 'proposed', false, 2], ['flow:accepted', 'accepted', false, 2], ['flow:refused', 'refused', false, 1],
            ['stage:q/stage1', 'Stage 1: foundation', true, 1], ['deferred:q/deferred', 'Deferred features', true, 1],
        ]);
        assert.deepEqual(s.sections[0].groups.map((g) => [g.category, g.categoryName, g.rows.map((r) => r.member)]), [['A', 'aRequest', ['q/t3']], ['F', 'fDefect', ['q/t4']]]);
        assert.deepEqual(s.sections[1].groups.map((g) => g.category), ['B', 'D'], 'categories in order');
        const [request] = s.sections[0].groups[0].rows;
        assert.deepEqual([request.source, request.sourceDetail], ['request', 'core (core@2.0.0)']);
        assert.deepEqual([s.sections[0].groups[1].rows[0].source, s.sections[0].groups[1].rows[0].sourceDetail], ['issue', 'issue:APP-alqaab']);
        const [own, fix] = s.sections[1].groups.flatMap((g) => g.rows);
        assert.deepEqual([own.source, own.release, fix.release], ['own', undefined, 'app@1.5.0']);
        const feature = s.sections[3].groups[0].rows[0];
        assert.deepEqual([feature.source, feature.blockedBy], ['feature', ['DEP-1']]);
        const gone = s.sections[2].groups[0].rows[0];
        assert.deepEqual([gone.title, gone.category, gone.problems], ['q/gone', '?', ['refDeleted']]);
    });

    test('PSM-4: no candidates group, a refusal, no products', () => {
        assert.deepEqual(buildCandidatesState({ quest: 'q', products: PRODUCTS, selected: 'app', listed: { ok: true, candidates: [] } }).empty, { kind: 'noCandidates', text: 'No candidates yet.' });
        assert.equal(buildCandidatesState({ quest: 'q', products: PRODUCTS, selected: 'app', listed: { ok: false, code: 'unknownProduct', error: 'Quest q has no product app.' } }).empty!.text, 'Quest q has no product app.');
        assert.equal(buildCandidatesState({ quest: 'q', products: [], listed: undefined }).empty!.kind, 'noProducts');
        assert.equal(buildCandidatesState({ quest: 'q', products: PRODUCTS }).empty!.kind, 'noSelection');
    });

    test('PSM-5: the issue views\' product scope', () => {
        const rows = [{ id: 'a', product: 'app' }, { id: 'b', product: 'core' }, { id: 'c' }];
        const of = (r: { product?: string }): string[] => (r.product ? [r.product] : []);
        const narrowed = scopeIssueRows(rows, of, { products: ['app', 'core'], selected: 'app', wholeQuest: false });
        assert.deepEqual(narrowed.rows.map((r) => r.id), ['a']);
        assert.deepEqual(narrowed.scope, { kind: 'product', product: 'app', wholeQuest: false, others: 2 });
        const whole = scopeIssueRows(rows, of, { products: ['app', 'core'], selected: 'app', wholeQuest: true });
        assert.deepEqual([whole.rows.length, whole.scope.kind, whole.scope.product], [3, 'wholeQuest', 'app']);
        assert.equal(scopeIssueRows(rows, of, { products: [], wholeQuest: false }).scope.kind, 'noProducts');
        assert.equal(scopeIssueRows(rows, of, { products: [], wholeQuest: false }).rows.length, 3);
        assert.equal(scopeIssueRows(rows, of, { products: ['app'], wholeQuest: false }).scope.kind, 'noSelection');
        assert.equal(scopeIssueRows(rows, of, { products: ['app'], selected: 'gone', wholeQuest: false }).scope.kind, 'noSelection', 'a product the quest does not have');
    });
});
