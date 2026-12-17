/** A stubbed release view (utils/releaseView.ts) for the RELEASES tree's tests (10_rcy3). */

import type { ProductView, ReleaseModel, ReleaseViewAnswer } from '../releaseView.js';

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
