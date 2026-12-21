/**
 * The RELEASE LINES page (release_cycles 10_rcy9; media/releaseLines/, drawn by media/shared/releaseLinesDraw.js) in
 * JSDOM, fed with the lines utils/releaseLines.ts builds from the stubbed release view and the fixture's Blueprint.
 *
 *   RLD-1 the drawing: a lane per line (production first), a released release a filled dot, a release in work a bar,
 *         a planned one a hollow dot; an arrow per take-in, replay and owed replay; the stages under their releases;
 *         the stages planned in no release and the deferred features at the end; the consolidation's time
 *   RLD-2 the clicks: a release posts openRelease, Consolidate posts consolidate and shows the answer, ↻ posts refresh
 *   RLD-3 no consolidation and no Blueprint: said; a product without releases; no lines at all
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub();

import { SomModelService } from '../../services/som-model-service.js';
import { buildReleaseLines, readConsolidation, readStagePlan, type ReleaseLines } from '../releaseLines.js';
import { LINES_FIXTURE, LINES_NOW, linesScenario } from './_releaseLinesFixture.js';

const ROOT = join(__dirname, '..', '..', '..');
const media = (...p: string[]): string => readFileSync(join(ROOT, 'media', ...p), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(): { w: Win; posted: Array<Record<string, unknown>> } {
    const body = media('releaseLines', 'index.html').split('<body>')[1].split('<script')[0];
    const dom = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    const posted: Array<Record<string, unknown>> = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))) });
    w.eval(media('shared', 'releaseLinesDraw.js'));
    w.eval(media('releaseLines', 'main.js'));
    return { w, posted };
}
const send = (w: Win, data: unknown): void => { w.dispatchEvent(new w.MessageEvent('message', { data: JSON.parse(JSON.stringify(data)) })); };
const q = (w: Win, sel: string): Win => w.document.querySelector(sel);
const all = (w: Win, sel: string): Win[] => [...w.document.querySelectorAll(sel)];
const click = (w: Win, el: Win): void => { el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); };
const text = (el: Win): string => el.textContent.replace(/\s+/g, ' ').trim();

function fullLines(): ReleaseLines {
    const view = linesScenario();
    return buildReleaseLines(view, 'app@q', { now: LINES_NOW, stagePlan: readStagePlan(SomModelService.instance, view.products[0])!, consolidation: readConsolidation(LINES_FIXTURE)! })!;
}

describe('the RELEASE LINES page (10_rcy9)', () => {
    test('RLD-1: the drawing', () => {
        const { w, posted } = setup();
        assert.deepEqual(posted, [{ type: 'ready' }]);
        send(w, { type: 'lines', lines: fullLines() });
        assert.deepEqual(all(w, 'g.lane').map((g) => [g.dataset.line, g.getAttribute('class')]), [['1.x', 'lane kind-production'], ['2.x', 'lane kind-nextMajor'], ['1.0.x', 'lane kind-other']]);
        const point = (ref: string): Win => q(w, `g.point[data-ref="${ref}"]`);
        assert.ok(point('app@1.1.0').classList.contains('released') && point('app@1.1.0').querySelector('circle.dot'));
        assert.ok(point('app@1.2.0').classList.contains('inWork') && point('app@1.2.0').querySelector('rect.bar.light-waiting'), 'in work: a bar');
        assert.ok(point('app@1.3.0').classList.contains('planned') && point('app@1.3.0').querySelector('circle.dot'), 'planned: a hollow dot');
        assert.match(text(point('app@1.1.0').querySelector('title')), /2026-04-01 \(app-v1\.1\.0\)/);
        assert.deepEqual(all(w, 'path.arrow').map((p) => p.getAttribute('class')), ['arrow kind-takeIn', 'arrow kind-replay', 'arrow kind-owed']);
        assert.deepEqual(all(w, 'g.stage').map((g) => [g.dataset.id, g.getAttribute('class')]), [
            ['STAGE-STAG-1', 'stage delivered'], ['STAGE-STAG-2', 'stage planned'], ['STAGE-STAG-3', 'stage delivered'],
        ]);
        assert.match(text(q(w, 'g.stage[data-id="STAGE-STAG-1"]')), /Foundation/);
        assert.deepEqual(all(w, 'ul.deferred li').map(text), ['FPE-ITEM-6 Archive'], 'the deferred features at the end');
        assert.equal(q(w, 'ul.stages'), null, 'every stage stands on a release');
        assert.match(text(q(w, '.source')), /consolidation of major 1, \d{4}-\d\d-\d\d \d\d:\d\d\. Stage plan from the Blueprint of app@1\.1\.0\./);
    });

    test('RLD-2: the clicks', () => {
        const { w, posted } = setup();
        send(w, { type: 'lines', lines: fullLines() });
        click(w, q(w, 'g.point[data-ref="app@1.0.1"] circle'));
        assert.deepEqual(posted.at(-1), { type: 'openRelease', ref: 'app@1.0.1' });
        click(w, q(w, 'button.consolidate'));
        assert.deepEqual(posted.at(-1), { type: 'consolidate' });
        send(w, { type: 'answer', action: 'Consolidate', ok: false, text: 'nothingReleased' });
        assert.equal(text(q(w, '.answer.fail')), 'Consolidate: nothingReleased');
        click(w, q(w, 'button.refresh'));
        assert.deepEqual(posted.at(-1), { type: 'refresh' });
    });

    test('RLD-3: without a consolidation, a Blueprint or releases', () => {
        const { w } = setup();
        const plain = buildReleaseLines(linesScenario(), 'app@q', { now: LINES_NOW, stagePlan: { blueprint: '/b', release: 'app@1.1.0', stages: [{ id: 'STAGE-STAG-9', name: 'Later', features: ['FPE-ITEM-9'] }], deferredFeatures: [] } })!;
        send(w, { type: 'lines', lines: plain });
        assert.match(text(q(w, '.source')), /No consolidation yet: delivered stages from the delivery records\./);
        assert.deepEqual(all(w, 'ul.stages li').map(text), ['STAGE-STAG-9 Later — FPE-ITEM-9'], 'a stage planned in no release at the end');
        send(w, { type: 'lines', lines: buildReleaseLines(linesScenario(), 'core@core', { now: LINES_NOW }) });
        assert.match(text(q(w, '#root')), /No Blueprint read: no stage plan\..*No releases of core@core yet\./);
        send(w, { type: 'empty', text: 'There is no product ghost@q.' });
        assert.equal(text(q(w, '#root')), 'There is no product ghost@q.');
    });
});
