/**
 * The Prompt Queue editor and an item stopped at its profile's subscription limit (rmcfollow9;
 * media/shared/queueEntryRenderFunctions.js `renderSubscriptionLimit`, media/queueEditor/main.js).
 *
 *   SLD-1 the panel: which profile hit which limit and when it resets, a picker of the other profiles preset to the
 *         fallback, Continue on profile (posts continueOnProfile with the picked profile) and Resume at reset (posts
 *         resumeAtReset); once Resume at reset was chosen, one line without the buttons
 *   SLD-2 the waiting row: Retry now, Retry all waiting of its run and of its profile (posting retryAllWaiting with
 *         the run / the profile); an item parked before its profile was recorded has no profile button
 *   SLD-3 the run's tab shows the stop: state `limit`, its tooltip naming the profile, the limit and the reset
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const readMedia = (...parts: string[]): string => readFileSync(join(__dirname, '..', '..', '..', 'media', ...parts), 'utf-8');

const PROFILES = [
    { id: 'plan-a', name: 'Plan A', noApiKey: false },
    { id: 'plan-b', name: 'Plan B', noApiKey: false },
    { id: 'plan-c', name: 'Plan C', noApiKey: false },
];
const MARK = {
    profileId: 'plan-a', profileName: 'Plan A', session: 'default', message: "You've hit your weekly limit · resets 12pm (Europe/Madrid)",
    at: '2026-12-28T10:30:00.000Z', limitType: 'seven_day', resetsAt: '2026-12-28T11:00:00.000Z', resetLabel: 'Sun, Dec 28, 12:00 PM', suggestedProfileId: 'plan-c',
};

function setup(t: { after(fn: () => void): void }, extra: Record<string, unknown>): { window: Win; posted: Array<Record<string, unknown>> } {
    const html = readMedia('queueEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const window = dom.window as Win;
    t.after(() => window.close());
    const posted: Array<Record<string, unknown>> = [];
    window.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(m), setState: () => undefined, getState: () => undefined });
    const item = {
        id: 'q1', status: 'waiting', type: 'normal', transport: 'anthropic', anthropicProfileId: 'plan-a', run: 'r2',
        originalText: 'Do the todo', expandedText: 'x', template: '(none)', createdAt: new Date().toISOString(),
        waitingUntil: '2026-12-28T11:02:00.000Z', waitingResetLabel: MARK.resetLabel, ...extra,
    };
    window.__INIT__ = { state: { items: [item], autoSend: true, anthropicProfiles: PROFILES, processRuns: ['default', 'r2'], currentRun: 'r2' }, queueDefaultPickerHtml: '', addFormPickerHtml: '' };
    window.eval([
        readMedia('shared', 'queueEntryUtils.js'),
        readMedia('shared', 'queueEntryRenderFunctions.js'),
        readMedia('shared', 'queueEntryMessageHandlers.js'),
        readMedia('queueEditor', 'main.js'),
    ].join('\n;\n'));
    return { window, posted };
}
const json = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

describe('Prompt Queue editor — a subscription limit (rmcfollow9)', () => {
    test('SLD-1: the panel, its picker and its buttons', (t) => {
        const { window, posted } = setup(t, { subscriptionLimit: MARK, waitingProfileId: 'plan-a' });
        const panel = window.document.querySelector('.subscription-limit');
        assert.ok(panel, 'the panel');
        assert.match(panel.textContent, /Subscription limit: profile "Plan A" hit its weekly limit — resets Sun, Dec 28, 12:00 PM; resumes by itself after the reset/);
        const select = panel.querySelector('select');
        assert.deepEqual(json([...select.options].map((o: Win) => o.value)), ['plan-b', 'plan-c'], 'not the stopped profile');
        assert.equal(select.value, 'plan-c', 'the fallback preselected');
        assert.deepEqual(json([...panel.querySelectorAll('button')].map((b: Win) => b.textContent)), ['Continue on profile', 'Resume at reset']);
        select.value = 'plan-b';
        panel.querySelectorAll('button')[0].click();
        panel.querySelectorAll('button')[1].click();
        assert.deepEqual(json(posted.filter((m) => m.type === 'continueOnProfile' || m.type === 'resumeAtReset')), [
            { type: 'continueOnProfile', id: 'q1', profileId: 'plan-b' },
            { type: 'resumeAtReset', id: 'q1' },
        ]);
        const chosen = setup(t, { subscriptionLimit: { ...MARK, atReset: true }, waitingProfileId: 'plan-a' }).window.document.querySelector('.subscription-limit');
        assert.equal(chosen.querySelectorAll('button').length, 0, 'Resume at reset chosen: one line');
        assert.match(chosen.textContent, /resumes by itself after the reset/);
    });

    test('SLD-2: Retry all waiting on the waiting row', (t) => {
        const { window, posted } = setup(t, { subscriptionLimit: MARK, waitingProfileId: 'plan-a' });
        const run = window.document.querySelector('[data-retry-all-waiting="run"]');
        const profile = window.document.querySelector('[data-retry-all-waiting="profile"]');
        assert.match(run.getAttribute('title'), /^Retry all waiting of run r2/);
        assert.match(profile.getAttribute('title'), /^Retry all waiting of profile plan-a/);
        window.retryAllWaiting('r2', '');
        window.retryAllWaiting('', 'plan-a');
        assert.match(run.getAttribute('onclick'), /retryAllWaiting\('r2', ''\)/);
        assert.match(profile.getAttribute('onclick'), /retryAllWaiting\('', 'plan-a'\)/);
        assert.deepEqual(json(posted.filter((m) => m.type === 'retryAllWaiting')), [
            { type: 'retryAllWaiting', run: 'r2' },
            { type: 'retryAllWaiting', profileId: 'plan-a' },
        ]);
        const legacy = setup(t, {}).window.document;
        assert.ok(legacy.querySelector('[data-retry-all-waiting="run"]'), 'an item parked before its profile was recorded: by run');
        assert.equal(legacy.querySelector('[data-retry-all-waiting="profile"]'), null, 'no profile button');
    });

    test('SLD-3: the run\'s tab shows the stop', (t) => {
        const { window } = setup(t, { subscriptionLimit: MARK, waitingProfileId: 'plan-a' });
        assert.equal(window.runTabState('r2'), 'limit');
        const tab = window.document.querySelector('#runTabs .run-tab[data-run="r2"]');
        assert.equal(tab.dataset.state, 'limit');
        assert.ok(tab.querySelector('.codicon-watch'));
        assert.match(tab.title, /stopped at a subscription limit.*; profile Plan A hit its seven day limit, resets Sun, Dec 28, 12:00 PM/);
        assert.equal(setup(t, {}).window.runTabState('r2'), 'idle', 'a plain parked item: as before');
    });
});
