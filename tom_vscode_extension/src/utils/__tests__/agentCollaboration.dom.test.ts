/**
 * AGENT COLLABORATION (media/agentCollaboration/main.js) in a JSDOM running the real script, fed the real model
 * (utils/agentCollabView.ts) of a release group with two partner child groups and the `default` groups (collab_execution
 * 10_cex1); the host is the posted messages.
 *
 *   ACD-1 the picker: the defaults first (a quest's `default` listed without a record), the release group with its two
 *         partner child groups nested under it; the selected group
 *   ACD-2 a release group: its supervisor (the release_master) with Revoke and Set parent…, the collaborators with
 *         their state, position and asking / waiting badges (a partner group's supervisor among them), the open
 *         exchanges (urgent and queued marked, Answer but on a tell), the release phase todos' Notifies and phase
 *         hold, the timing, the log, the links to RELEASES and the RELEASE EXPLORER
 *   ACD-3 the supervisor per group kind: a `default` group's quest master; a partner group without one says who should
 *   ACD-4 the actions post their messages
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { buildAgentCollabView } from '../agentCollabView';
import { collabInput } from './_agentCollabFixture';

const ROOT = join(__dirname, '..', '..', '..');
const asset = (file: string): string => readFileSync(join(ROOT, 'media', 'agentCollaboration', file), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(selected?: { quest: string; name: string }): { w: Win; posted: Array<Record<string, unknown>> } {
    const body = asset('index.html').split('<body>')[1].split('<script')[0];
    const dom = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    const posted: Array<Record<string, unknown>> = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))) });
    w.eval(asset('main.js'));
    const view = buildAgentCollabView({ ...collabInput(), ...(selected ? { selected } : {}) });
    w.dispatchEvent(new w.MessageEvent('message', { data: JSON.parse(JSON.stringify({ type: 'state', view })) }));
    return { w, posted };
}
const q = (w: Win, sel: string): Win => w.document.querySelector(sel);
const all = (w: Win, sel: string): Win[] => [...w.document.querySelectorAll(sel)];
const text = (el: Win): string => el.textContent.replace(/\s+/g, ' ').trim();
const RELEASE = { quest: 'q', name: 'app@1.5.0' };

describe('AGENT COLLABORATION (10_cex1)', () => {
    test('ACD-1: the picker with nested groups', () => {
        const { w, posted } = setup(RELEASE);
        assert.deepEqual(posted, [{ type: 'ready' }]);
        assert.deepEqual(all(w, '#group option').map((o: Win) => [o.value, Number(o.dataset.depth), o.textContent.trim()]), [
            ['core|default', 0, 'core · default (no supervisor)'],
            ['q|default', 0, 'q · default'],
            ['q|app@1.5.0', 0, 'app@1.5.0'],
            ['core|app@1.5.0/core', 1, 'core (partner)'],
            ['uam|app@1.5.0/uam', 1, 'uam (partner) (no supervisor)'],
        ]);
        assert.equal(q(w, '#group').value, 'q|app@1.5.0');
    });

    test('ACD-2: a release group', () => {
        const { w } = setup(RELEASE);
        assert.match(text(q(w, '.supervisor')), /^q\/rel-app-1_5_0 release_master since 2026-12-17T08:00:00Z\s*Revoke\s*Set parent…$/);
        assert.deepEqual(all(w, '.collaborator').map((c: Win) => c.dataset.run), ['q/dev', 'q/docs', 'core/quest-master'], 'the partner group\'s supervisor collaborates');
        const dev = q(w, '.collaborator[data-run="q/dev"]');
        assert.match(text(dev), /waiting for user\s*asking 1\s*waiting 1\s*at phase3 › review/);
        assert.match(text(q(w, '.collaborator[data-run="q/docs"]')), /running.*writing the guide/);
        assert.deepEqual(all(w, '.exchange').map((x: Win) => x.dataset.id), ['x1', 'x2'], 'the group\'s open exchanges only');
        assert.ok(q(w, '.exchange[data-id="x1"] .chip.urgent'));
        assert.ok(q(w, '.exchange[data-id="x2"] .chip.queued'));
        assert.equal(all(w, '.exchange button.answer').length, 2);
        assert.match(text(q(w, '.phaseTodo[data-id="ph1"]')), /phase3 manual\s*✔ g1-ph1 · … g2-ph1 · … done-ph1/);
        assert.match(text(q(w, '.phaseTodo[data-id="ph2"]')), /phase4 process tom_specs_phase\s*phase hold: waits for core\/c1/);
        assert.equal(text(q(w, '.timing')), 'quiet check last 2026-12-17T08:30:00Z, every 60 min · last event 2026-12-17T08:45:00Z');
        assert.ok(text(q(w, '.log')).includes('ask q/dev → q/rel-app-1_5_0: Which phase?'));
        assert.ok(text(q(w, '.log')).includes('tell q/docs → q/rel-app-1_5_0: Guide written (answered)'));
        assert.ok(q(w, 'button.showRelease') && q(w, 'button.openExplorer'));
    });

    test('ACD-3: the supervisor per group kind', () => {
        const d = setup({ quest: 'q', name: 'default' });
        assert.match(text(q(d.w, '.supervisor')), /^q\/quest-master quest_master/);
        assert.deepEqual(all(d.w, '.collaborator').map((c: Win) => c.dataset.run), ['q/chores']);
        assert.equal(q(d.w, 'button.showRelease'), null, 'no release under a default group');
        const p = setup({ quest: 'uam', name: 'app@1.5.0/uam' });
        assert.match(text(q(p.w, '.supervisor')), /none — the quest master of uam supervises this group/);
        assert.ok(q(p.w, '.phaseTodo'), 'a partner group shows its release');
    });

    test('ACD-4: the actions', () => {
        const { w, posted } = setup(RELEASE);
        posted.length = 0;
        const sel = q(w, '#group');
        sel.value = 'core|app@1.5.0/core';
        sel.dispatchEvent(new w.Event('change', { bubbles: true }));
        for (const s of ['.exchange[data-id="x1"] button.answer', 'button.revoke', 'button.setParent', 'button.showRelease', 'button.openExplorer', 'button.refresh']) { q(w, s).click(); }
        assert.deepEqual(posted, [
            { type: 'select', quest: 'core', name: 'app@1.5.0/core' }, { type: 'answer', id: 'x1' }, { type: 'revoke', quest: 'q', name: 'app@1.5.0' },
            { type: 'setParent', quest: 'q', name: 'app@1.5.0' }, { type: 'showRelease', release: 'app@1.5.0', quest: 'q' },
            { type: 'openExplorer', release: 'app@1.5.0', quest: 'q' }, { type: 'refresh' },
        ]);
    });
});
