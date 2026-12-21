/**
 * The RELEASE LINES page's data (release_cycles 10_rcy9; utils/releaseLines.ts).
 *
 *   RLIN-1 the lanes: the production line first, the next major's line, then the other lines; a line from the PRM,
 *          else `<major>.x`; a product the view does not hold has none
 *   RLIN-2 the points per state: released at its release date with its tag, in work from its start (to now), planned
 *          at its planned date; the page's date range
 *   RLIN-3 the arrows: a take-in, a replay and an owed replay, each from the giving release to the receiving one
 *   RLIN-4 the stages and deferred features: the Blueprint of the newest release folder holding one, read with the
 *          runtime; delivered by the consolidation, else by a delivery record; planned by change items; unplanned
 *   RLIN-5 the explorer's line strip: the release's lane reduced to its neighbours, the arrows it gives or receives
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub();

import { SomModelService } from '../../services/som-model-service.js';
import { buildReleaseLines, lineStripOf, readConsolidation, readStagePlan } from '../releaseLines.js';
import { LINES_FIXTURE, LINES_NOW, linesScenario } from './_releaseLinesFixture.js';
import { model } from './_releaseViewStub.js';

const lines = (o: { plan?: boolean } = {}) => {
    const view = linesScenario();
    const stagePlan = o.plan ? readStagePlan(SomModelService.instance, view.products[0]) : undefined;
    const consolidation = o.plan ? readConsolidation(LINES_FIXTURE) : undefined;
    return buildReleaseLines(view, 'app@q', { now: LINES_NOW, ...(stagePlan ? { stagePlan } : {}), ...(consolidation ? { consolidation } : {}) })!;
};

describe('the RELEASE LINES data (10_rcy9)', () => {
    test('RLIN-1: the lanes', () => {
        const l = lines();
        assert.deepEqual(l.lanes.map((x) => [x.line, x.kind]), [['1.x', 'production'], ['2.x', 'nextMajor'], ['1.0.x', 'other']]);
        assert.deepEqual(l.lanes[0].points.map((p) => p.version), ['1.0.0', '1.1.0', '1.2.0', '1.3.0'], 'by version');
        const bare = buildReleaseLines({ stamp: 's', unknownProducts: [], products: [{ ...linesScenario().products[0], inWork: [], planned: [], released: [model('3.1.0', { prm: undefined })] }] }, 'app@q', { now: LINES_NOW })!;
        assert.deepEqual(bare.lanes.map((x) => [x.line, x.kind]), [['3.x', 'production']], 'no PRM: <major>.x');
        assert.equal(buildReleaseLines(linesScenario(), 'ghost@q'), undefined);
        assert.deepEqual([l.ref, l.name, l.now], ['app@q', 'The App', '2026-12-21']);
    });

    test('RLIN-2: the points per state', () => {
        const pts = Object.fromEntries(lines().lanes.flatMap((x) => x.points).map((p) => [p.version, p]));
        assert.deepEqual([pts['1.1.0'].status, pts['1.1.0'].date, pts['1.1.0'].tag, pts['1.1.0'].base], ['released', '2026-04-01', 'app-v1.1.0', '1.0.0']);
        assert.deepEqual([pts['1.2.0'].status, pts['1.2.0'].start, pts['1.2.0'].date, pts['1.2.0'].light], ['inWork', '2026-10-01', undefined, 'waiting'], 'a bar from its start to now');
        assert.equal(pts['2.0.0'].start, '2026-11-01', 'a planned start when it has not started');
        assert.deepEqual([pts['1.3.0'].status, pts['1.3.0'].date], ['planned', '2027-03-01']);
        assert.deepEqual(lines().range, { from: '2026-01-10', to: '2027-03-01' });
    });

    test('RLIN-3: the arrows', () => {
        assert.deepEqual(lines().arrows.map((a) => [a.kind, a.from, a.to, a.entry, a.date ?? '']), [
            ['takeIn', 'app@1.0.1', 'app@1.2.0', 'TAKIN-1', '2026-10-05'],
            ['replay', 'app@1.0.1', 'app@1.3.0', 'REPLAY-1', ''],
            ['owed', 'app@1.0.1', 'app@2.0.0', 'OWED-1', '2026-11-02'],
        ]);
    });

    test('RLIN-4: the stages and the deferred features', () => {
        const l = lines({ plan: true });
        assert.equal(l.stagePlan?.release, 'app@1.1.0', 'the newest release folder holding a Blueprint');
        assert.equal(path.basename(l.stagePlan!.blueprint), 'app.sbp.tomspecs.yaml');
        const s = Object.fromEntries(l.stages.map((x) => [x.id, x]));
        assert.deepEqual(Object.keys(s), ['STAGE-STAG-1', 'STAGE-STAG-2', 'STAGE-STAG-3']);
        assert.deepEqual([s['STAGE-STAG-1'].name, s['STAGE-STAG-1'].state, s['STAGE-STAG-1'].on, s['STAGE-STAG-1'].deliveredFrom], ['Foundation', 'delivered', 'app@1.0.0', 'consolidation']);
        assert.deepEqual(s['STAGE-STAG-2'].features, ['FPE-ITEM-2', 'FPE-ITEM-3', 'FPE-ITEM-5']);
        assert.deepEqual([s['STAGE-STAG-2'].state, s['STAGE-STAG-2'].on, s['STAGE-STAG-2'].plannedIn], ['planned', 'app@1.2.0', ['app@1.2.0']]);
        assert.deepEqual([s['STAGE-STAG-3'].state, s['STAGE-STAG-3'].on, s['STAGE-STAG-3'].deliveredFrom], ['delivered', 'app@1.1.0', 'deliveryRecord']);
        assert.deepEqual(l.deferredFeatures, [{ id: 'FPE-ITEM-6', name: 'Archive' }]);
        assert.equal(l.consolidation?.major, 1);
        assert.match(l.consolidation!.at, /^\d{4}-\d\d-\d\dT/, 'the time of the result it draws');
        const noPlan = lines();
        assert.deepEqual([noPlan.stages, noPlan.deferredFeatures, noPlan.stagePlan, noPlan.consolidation], [[], [], undefined, undefined]);
        const unplanned = buildReleaseLines(linesScenario(), 'app@q', { now: LINES_NOW, stagePlan: { blueprint: '/b', release: 'app@1.1.0', stages: [{ id: 'STAGE-STAG-9', name: 'Later', features: [] }], deferredFeatures: [] } })!;
        assert.deepEqual([unplanned.stages[0].state, unplanned.stages[0].on], ['unplanned', undefined]);
        assert.equal(readConsolidation(path.join(LINES_FIXTURE, 'releases')), undefined, 'no consolidation folder');
    });

    test('RLIN-5: the line strip', () => {
        const strip = lineStripOf(lines(), 'app@1.2.0')!;
        assert.deepEqual([strip.product, strip.line], ['app@q', '1.x']);
        assert.deepEqual(strip.points.map((p) => p.version), ['1.1.0', '1.2.0', '1.3.0'], 'its neighbours on the line');
        assert.deepEqual(strip.arrows.map((a) => a.id), ['app@1.2.0#takeIn:TAKIN-1']);
        assert.deepEqual(strip.others.map((p) => [p.version, p.line]), [['1.0.1', '1.0.x']]);
        const first = lineStripOf(lines(), 'app@1.0.0')!;
        assert.deepEqual(first.points.map((p) => p.version), ['1.0.0', '1.1.0']);
        assert.equal(lineStripOf(lines(), 'app@9.9.9'), undefined);
    });
});
