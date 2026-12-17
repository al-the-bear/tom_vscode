/** A stubbed release view (utils/releaseView.ts) for the RELEASES tree's (10_rcy3) and RELEASE EXPLORER's (10_rcy4) tests. */

import type { ProductView, ReleaseModel, ReleaseViewAnswer } from '../releaseView.js';
import type { ExplorerInput } from '../releaseExplorerModel.js';

export function model(version: string, o: Partial<ReleaseModel> = {}): ReleaseModel {
    return {
        ref: `app@${version}`, product: 'app', quest: 'q', version, status: 'released', light: 'idle', reasons: [], atRisk: false, atRiskReasons: [],
        marks: [], phaseTodos: [], results: [], folder: `/r/products/app/releases/${version}`,
        prm: { release: { kind: 'minor' }, changeItems: [], providers: [], dependencyChanges: [], syncPoints: [], takenIn: [], owedReplays: [], replays: [], deliveryRecord: {}, defects: [] },
        ...o,
    };
}

export function product(o: Partial<ProductView> = {}): ProductView {
    return { ref: 'app@q', product: 'app', quest: 'q', name: 'The App', folder: 'products/app', projects: [], marks: [], inWork: [], planned: [], released: [], releasedTotal: 0, ...o };
}

export function stubAnswer(): ReleaseViewAnswer {
    const inWork = model('1.5.0', {
        status: 'inWork', light: 'needsYou', atRisk: true, atRiskReasons: ['dependency DEP-1: late'],
        prm: { ...model('x').prm!, release: { kind: 'minor', releasePath: 'short' }, owedReplays: [{ id: 'OWED-1' }, { id: 'OWED-2' }] },
        releaseTodo: { id: 'rel1', title: 'Spec', status: 'group', process: { process: 'tom_specs', run: 'rel-app-1_5_0', phase: 'phase3', phaseIteration: 1, step: 'review', stepIteration: 1, completed: false, decision: false, gatesPassed: [], variables: {} } },
    });
    const released = ['1.4.0', '1.3.0', '1.2.0', '1.1.0', '1.0.0'].map((v) => model(v));
    return {
        stamp: 's',
        products: [
            product({ inWork: [inWork], planned: [model('1.6.0', { status: 'planned', light: 'waiting' })], released, releasedTotal: 5 }),
            product({ ref: 'away@q', product: 'away', name: 'Away', marks: ['windowClosed', 'notOnThisMachine'], repository: 'away_repo', inWork: [model('2.0.0', { ref: 'away@2.0.0', product: 'away', status: 'inWork', folder: undefined, prm: undefined, marks: ['notOnThisMachine', 'prmUnavailable'] })] }),
            product({ ref: 'old@q', product: 'old', name: 'Old', marks: ['notMigrated'] }),
            product({ ref: 'core@core', product: 'core', quest: 'core', name: 'Core', marks: ['windowClosed'] }),
        ],
        unknownProducts: [{ quest: 'orphan', releaseTodos: [{ id: 'relg', release: 'ghost@1.0.0' }], mark: 'productUnknown' }],
    };
}

/** A release in work with every section filled. */
export function fullRelease(): ReleaseModel {
    const base = model('1.5.0');
    return model('1.5.0', {
        status: 'inWork', prmStatus: 'inWork', light: 'waiting', reasons: ['dependency DEP-1 is not agreed'], atRisk: true, atRiskReasons: ['dependency DEP-1: available 2027-06-01, needed by 2027-03-15'],
        prm: {
            ...base.prm!,
            release: { kind: 'minor', line: '1.x', base: '1.4.0', releasePath: 'full' },
            changeItems: [{ id: 'CHI-ITEM-1', title: 'Tenant export', category: 'cFeature', source: 'issue', status: 'specified' }, { id: 'CHI-ITEM-2', title: 'A fix', category: 'fDefect', status: 'taken' }],
            providers: [{ id: 'PRV-PROV-1', name: 'Core', kind: 'internalTomSpecs' }],
            dependencyChanges: [{ id: 'DEP-1', title: 'Export API', provider: 'PRV-PROV-1', form: 'candidate', status: 'in-progress', state: null, neededBy: { byContract: 'phase4' }, providerRelease: 'core@2.4.0', due: '2027-03-15' }],
            syncPoints: [{ id: 'SYNPOI-SYNC-1', partnerProduct: 'core', partnerRelease: '2.4.0', state: 'open', sharedSections: ['SHSEC-SHAR-1', 'SHSEC-SHAR-2'] }],
            owedReplays: [{ id: 'OWED-1', version: '1.3.1', date: '2026-12-01' }],
            defects: [{ item: 'CHI-ITEM-2', title: 'A fix', rootCause: 'f2MissingCriterion', escapeNote: 'the import path', clarifications: ['FACRIT-ITEM-3'], regressionTests: [], evidence: [{ side: 'base', result: 'fail', commit: 'abcdef1234', date: '2026-12-10' }, { side: 'release', result: 'pass', commit: '1234abcd99' }] }],
        },
        releaseTodo: { id: 'rel1', title: 'Spec', status: 'group', process: { process: 'tom_specs', run: 'rel-app-1_5_0', phase: 'phase3', phaseIteration: 1, step: 'review', stepIteration: 1, completed: false, decision: false, gatesPassed: ['phase2/gate2'], variables: {} } },
        phaseTodos: [{ id: 'ph3', title: 'Phase 3', releasePhase: 'phase3', status: 'group', members: [
            { ref: 'q/m1', quest: 'q', id: 'm1', title: 'Own work', status: 'in-progress', otherQuest: false },
            { ref: 'core/c1', quest: 'core', id: 'c1', title: 'Core work', status: 'not-started', otherQuest: true },
        ] }],
        results: [
            { check: 'trace.CHI-ITEM-1', file: '/r/results/trace.CHI-ITEM-1.json', at: '2026-12-16T10:00:00Z', result: { result: { sections: [{ specified: 'yes', codeSpecs: 'yes', test: 'no', implemented: 'notApplicable', verified: 'notApplicable' }] } } },
            { check: 'dep-check', file: '/r/results/dep-check.json', at: '2026-12-15T09:00:00Z', result: { findings: [{ code: 'ciNoTodo', item: 'CHI-ITEM-2' }] } },
            { check: 'sync-check.core', file: '/r/results/sync-check.core.json', at: '2026-12-14T08:00:00Z', result: { sections: [{ section: 'SHSEC-SHAR-1', verdict: 'equal' }, { section: 'SHSEC-SHAR-2', verdict: 'conflict' }] } },
        ],
    });
}

export function input(release: ReleaseModel = fullRelease(), o: Partial<ExplorerInput> = {}): ExplorerInput {
    return {
        release, product: product({ name: 'The App' }),
        phases: [{ id: 'phase2', steps: ['deepening', 'gate2'] }, { id: 'phase3', steps: ['review', 'gate3'] }],
        gateReports: { 'phase2/gate2': '/r/phase2/gate2.result.md' },
        roundReports: [{ round: 'round-1', file: '/r/phase3/round-1.change-report.md' }], releaseReports: [],
        holds: [{ id: 'item7', text: 'the phase hold before phase 4' }], windowQuest: 'q', ...o,
    };
}
