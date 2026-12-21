/** The WORKSPACE RELEASE MAP's scenario (10_rcy8): app (quest q) and core (quest core) in work, depending on each other. */

import type { ReleaseModel, ReleaseViewAnswer } from '../releaseView.js';
import { model, product } from './_releaseViewStub.js';

const proc = (phase: string, step: string): NonNullable<ReleaseModel['releaseTodo']> => ({ id: 'rel', title: 'rel', status: 'group', process: { process: 'tom_specs', run: 'rel', phase, phaseIteration: 1, step, stepIteration: 1, completed: false, decision: false, gatesPassed: [], variables: {} } });

export function scenario(): ReleaseViewAnswer {
    const app = model('1.5.0', {
        status: 'inWork', light: 'waiting', atRiskReasons: ['dependency DEP-1: available 2027-06-01, needed by 2027-03-15'], atRisk: true,
        releaseTodo: proc('phase3', 'review'),
        prm: {
            ...model('x').prm!,
            release: { kind: 'minor', plannedRelease: '2027-04-01' },
            providers: [{ id: 'PRV-PROV-1', name: 'core', quest: 'core' }, { id: 'PRV-PROV-2', name: 'uam', quest: 'uam' }],
            dependencyChanges: [
                { id: 'DEP-1', title: 'Export API', provider: 'PRV-PROV-1', providerRelease: 'core@2.4.0', status: 'in-progress', state: 'negotiating', due: '2027-03-15' },
                { id: 'DEP-2', title: 'Sign-in hook', provider: 'PRV-PROV-2', status: 'in-progress', state: 'agreed' },
                { id: 'DEP-3', title: 'Dropped', provider: 'PRV-PROV-1', providerRelease: 'core@2.4.0', status: 'cancelled' },
            ],
            syncPoints: [{ id: 'SYNPOI-SYNC-1', partnerProduct: 'core', partnerRelease: '2.4.0', state: 'decided' }],
            owedReplays: [{ id: 'OWED-1', version: '1.3.1', date: '2026-12-01' }],
        },
        phaseTodos: [{ id: 'ph3', title: 'Phase 3', releasePhase: 'phase3', status: 'group', members: [
            { ref: 'q/m1', quest: 'q', id: 'm1', title: 'Own', status: 'in-progress', otherQuest: false },
            { ref: 'core/c1', quest: 'core', id: 'c1', title: 'Core work', status: 'not-started', otherQuest: true },
        ] }],
    });
    const core = model('2.4.0', {
        ref: 'core@2.4.0', product: 'core', quest: 'core', status: 'inWork', light: 'running', folder: '/r/products/core/releases/2.4.0',
        prm: { ...model('x').prm!, release: { kind: 'minor', plannedRelease: '2027-06-01' },
            providers: [{ id: 'PRV-PROV-1', name: 'app', quest: 'q' }],
            dependencyChanges: [{ id: 'DEP-1', title: 'App callback', provider: 'PRV-PROV-1', providerRelease: 'app@1.5.0', status: 'in-progress', state: 'agreed', due: '2027-05-01' }] },
    });
    return {
        stamp: 's',
        products: [
            product({ inWork: [app], planned: [model('1.6.0', { status: 'planned' })], released: [model('1.3.1')] }),
            product({ ref: 'core@core', product: 'core', quest: 'core', name: 'Core', inWork: [core] }),
        ],
        unknownProducts: [],
    };
}

