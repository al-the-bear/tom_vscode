/**
 * The Process status editor's page (media/processStatus/main.js, vscimpb202), in a JSDOM running its real script
 * against a stand-in host.
 *
 *   PSE-1 the page asks for its model; the quest, the run, the process, its position, the step running and the
 *         run's files are drawn; a file link posts `openFile` (a process definition with its opener)
 *   PSE-2 the spec section: the spec root, the matrix written when, its summary and its tables; Refresh and Set spec
 *         root post their requests; a link inside the matrix posts `openLink`; while it regenerates Refresh is off
 *   PSE-3 no spec root: why, the candidates and Set spec root; a run without a process says so; a run with no spec
 *         section draws none
 *   PSE-4 the PROCESS view's status button (beside the process) posts `openStatus`
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(panel = 'processStatus'): { w: Win; posted: Array<Record<string, unknown>> } {
    const own = (file: string): string => readFileSync(join(ROOT, 'media', panel, file), 'utf-8');
    const body = own('index.html').split('<body>')[1].split('<script')[0].replace(/\{\{[a-zA-Z]+\}\}/g, '');
    const w = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only', pretendToBeVisual: true }).window as Win;
    const posted: Array<Record<string, unknown>> = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))), setState: () => undefined, getState: () => undefined });
    w.eval(own('main.js'));
    return { w, posted };
}
const send = (w: Win, model: Record<string, unknown>): void => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'model', model } })); };
const f = (p: string, exists = true): Record<string, unknown> => ({ path: `/root/${p}`, display: p, exists });

const BASE = {
    quest: { id: 'tom_uam', folder: f('_ai/quests/tom_uam'), shortDescriptionHtml: '<h1>Tom UAM</h1>' },
    run: { name: 'tom_specs', subject: 'Initial development of UAM', count: 3 },
    process: { id: 'tom_specs', name: 'TomSpecs', definition: f('_ai/processes/tom_specs/tom_specs.process.yaml'), description: f('_ai/processes/tom_specs/tom_specs.md'), valid: true },
    position: 'Phase 3 › 03 Iteration (#4)',
    completed: false,
    role: 'spec_author',
    levels: [],
    stepRun: { left: 3, held: false, to: 'Phase 3 › 04 Final Consistency' },
    stateFile: f('_ai/quests/tom_uam/config/process-state.tom_uam.tom_specs.yaml'),
    documents: [{ label: 'Blueprint', display: 'tom_uam/tom_specs/documents/sbp.tomspecs.md', path: '/root/tom_uam/tom_specs/documents/sbp.tomspecs.md', exists: true, unresolved: [], opener: 'mdBrowser', processId: '' }],
    spec: {
        found: true, from: 'repositories', specRoot: { path: '/root/tom_uam/tom_specs', display: 'tom_uam/tom_specs' },
        statusFile: f('tom_uam/tom_specs/quality/status.md'), updatedAt: '2026-12-04T06:00:00.000Z',
        summary: ['Phase 2: 0/1 accepted (VERIFY 1); gates: none run'],
        html: '<h2>Phase 2</h2><table><tr><th>Document</th></tr><tr><td><a href="../documents/sbp.tomspecs.yaml">SBP</a></td></tr></table>',
        refreshing: null, lastRun: { ok: true, at: '2026-12-04T06:00:00.000Z', seconds: 81, summary: [] },
    },
};

describe('Process status editor', () => {
    test('PSE-1: the run and its files', () => {
        const { w, posted } = setup();
        assert.deepEqual(posted[0], { type: 'ready' });
        send(w, BASE);
        const text = w.document.body.textContent;
        for (const s of ['tom_uam — run tom_specs', 'Initial development of UAM', '3 run(s)', 'TomSpecs', 'Phase 3 › 03 Iteration (#4)', 'spec_author', 'running — 3 item(s) left', 'process-state.tom_uam.tom_specs.yaml', 'Blueprint']) {
            assert.ok(text.includes(s), `shows ${s}`);
        }
        w.document.querySelector('[data-path="/root/_ai/processes/tom_specs/tom_specs.process.yaml"]').click();
        assert.deepEqual(posted.at(-1), { type: 'openFile', path: '/root/_ai/processes/tom_specs/tom_specs.process.yaml' });
        w.document.querySelector('[data-opener="mdBrowser"]').click();
        assert.deepEqual(posted.at(-1), { type: 'openFile', path: '/root/tom_uam/tom_specs/documents/sbp.tomspecs.md', opener: 'mdBrowser' });
    });

    test('PSE-2: the spec section', () => {
        const { w, posted } = setup();
        send(w, BASE);
        const text = w.document.body.textContent;
        assert.ok(text.includes('tom_uam/tom_specs'));
        assert.ok(text.includes('found in the quest\'s repositories'));
        assert.ok(text.includes('Phase 2: 0/1 accepted'));
        assert.ok(text.includes('Regenerated') && text.includes('81 s'));
        w.document.querySelector('[data-action="refresh"]').click();
        assert.deepEqual(posted.at(-1), { type: 'refresh' });
        w.document.querySelector('[data-action="setSpecRoot"]').click();
        assert.deepEqual(posted.at(-1), { type: 'setSpecRoot' });
        w.document.querySelector('#matrix a').click();
        assert.deepEqual(posted.at(-1), { type: 'openLink', href: '../documents/sbp.tomspecs.yaml' });
        send(w, { ...BASE, spec: { ...BASE.spec, refreshing: { since: '2026-12-04T06:05:00.000Z' } } });
        assert.equal(w.document.querySelector('[data-action="refresh"]').disabled, true);
        assert.ok(w.document.body.textContent.includes('Regenerating'));
        const before = posted.length;
        w.document.querySelector('[data-action="refresh"]').click();
        assert.equal(posted.length, before, 'no second run while one runs');
        send(w, { ...BASE, spec: { ...BASE.spec, lastRun: { ok: false, at: '2026-12-04T06:06:00.000Z', seconds: 1, summary: [], error: 'tomspecs is not available' } } });
        assert.ok(w.document.querySelector('.error').textContent.includes('tomspecs is not available'));
    });

    test('PSE-3: no spec root, no process, no spec section', () => {
        const { w, posted } = setup();
        send(w, { ...BASE, spec: { found: false, reason: 'Several spec roots in the quest\'s repositories', candidates: ['a/specs', 'b/specs'] } });
        const text = w.document.body.textContent;
        assert.ok(text.includes('Several spec roots') && text.includes('a/specs') && text.includes('b/specs'));
        w.document.querySelector('[data-action="setSpecRoot"]').click();
        assert.deepEqual(posted.at(-1), { type: 'setSpecRoot' });
        send(w, { ...BASE, process: null, spec: null, stepRun: null });
        assert.ok(w.document.body.textContent.includes('follows no process yet'));
        assert.equal(w.document.querySelector('[data-action="refresh"]'), null, 'no spec section');
    });

    test('PSE-4: the PROCESS view\'s status button', () => {
        const { w, posted } = setup('processPanel');
        const def = { id: 'tom_specs', name: 'TomSpecs', phases: [{ id: 'p2', name: 'Phase 2', steps: [{ id: 'draft', name: 'Draft', prompt: 'x' }], gate: { id: 'g2' } }] };
        w.dispatchEvent(new w.MessageEvent('message', { data: {
            type: 'state', quest: 'q1', processes: [{ id: 'tom_specs', name: 'TomSpecs', valid: true }],
            state: { process: 'tom_specs', phase: 'p2', phaseIteration: 1, step: 'draft', stepIteration: 1, substep: '', substepIteration: 1, completed: false },
            definition: def, description: '', stepRole: '', chatRole: '', stepRun: null, moves: [], levels: [], startable: 0, documents: [], runs: [], run: 'r1',
        } }));
        const btn = w.document.querySelector('button[data-status]');
        assert.ok(btn, 'the status button beside the process');
        assert.match(btn.title, /Process status/);
        btn.click();
        assert.deepEqual(posted.at(-1), { type: 'openStatus' });
        w.close();
    });
});
