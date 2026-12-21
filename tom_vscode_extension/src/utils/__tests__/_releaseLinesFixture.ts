/**
 * The RELEASE LINES page's stubbed release view (release_cycles 10_rcy9): product app of quest q on three lines —
 * the production line 1.x (1.0.0 and 1.1.0 released, 1.2.0 in work, 1.3.0 planned), the next major's line 2.x (2.0.0
 * in work) and the maintenance line 1.0.x (1.0.1 released) — with a take-in, a replay and an owed replay from 1.0.1;
 * the Blueprint and the consolidation are the files of `fixtures/release-lines/app/`.
 */

import * as path from 'path';

import type { ReleaseModel, ReleaseViewAnswer } from '../releaseView.js';
import { model, product } from './_releaseViewStub.js';

export const LINES_FIXTURE = path.join(__dirname, '..', '..', '..', 'src', 'utils', '__tests__', 'fixtures', 'release-lines', 'app');
export const LINES_NOW = '2026-12-21T10:00:00Z';

const rel = (version: string, status: ReleaseModel['status'], release: Record<string, unknown>, o: Partial<NonNullable<ReleaseModel['prm']>> = {}, folder?: string): ReleaseModel => {
    const base = model(version);
    return model(version, { status, ...(folder ? { folder } : {}), prm: { ...base.prm!, release: { kind: 'minor', ...release }, ...o } });
};

export function linesScenario(): ReleaseViewAnswer {
    const released = [
        rel('1.0.0', 'released', { line: '1.x', kind: 'initial', actualRelease: '2026-01-10', tag: 'app-v1.0.0' }, { deliveryRecord: { stagesDelivered: ['STAGE-STAG-1'] } }),
        rel('1.0.1', 'released', { line: '1.0.x', kind: 'patch', base: '1.0.0', actualRelease: '2026-02-15', tag: 'app-v1.0.1' }),
        rel('1.1.0', 'released', { line: '1.x', base: '1.0.0', actualRelease: '2026-04-01', tag: 'app-v1.1.0' }, { deliveryRecord: { stagesDelivered: ['STAGE-STAG-3'] } }, path.join(LINES_FIXTURE, 'releases', '1.1.0')),
    ];
    const inWork = [
        { ...rel('1.2.0', 'inWork', { line: '1.x', base: '1.1.0', actualStart: '2026-10-01', plannedRelease: '2027-01-15' }, {
            changeItems: [{ id: 'CHI-ITEM-1', title: 'Exports', stages: ['STAGE-STAG-2'] }],
            takenIn: [{ id: 'TAKIN-1', version: '1.0.1', date: '2026-10-05' }],
        }), light: 'waiting' as const },
        rel('2.0.0', 'inWork', { line: '2.x', kind: 'major', base: '1.1.0', plannedStart: '2026-11-01' }, { owedReplays: [{ id: 'OWED-1', version: '1.0.1', date: '2026-11-02' }] }),
    ];
    const planned = [rel('1.3.0', 'planned', { line: '1.x', base: '1.2.0', plannedRelease: '2027-03-01' }, { replays: [{ id: 'REPLAY-1', version: '1.0.1' }] })];
    return {
        stamp: 's',
        products: [
            product({ folder: 'products/app', inWork, planned, released, releasedTotal: 3 }),
            product({ ref: 'core@core', product: 'core', quest: 'core', name: 'Core' }),
        ],
        unknownProducts: [],
    };
}
