/**
 * A run's RUNS chip opens the run (vscimpb209; src/handlers/runOpen.ts, the `openRun` request of
 * src/services/windowRequests.ts).
 *
 *   OR-1 the plan: a run of this window is opened here; another window's is resolved (a reloaded window by its quest's
 *        live one, which may be this window), sent the request when it has a heartbeat; the chip shows the question for
 *        *waiting for user*, else the queue
 *   OR-2 here: the run selected (not when it is the current one already), then its question or its queue shown; a run
 *        the quest does not have is a notice, nothing shown
 *   OR-3 another window: the request sent and the window brought to the front; without a live window no request, the
 *        window still brought to the front when it can be, and a notice to pick the run there (or that it is gone); a
 *        window that cannot be brought forward after the request: a notice to switch to it
 *   OR-4 the request through the channel: sent to a window's folder, taken there by its `openRun` handler with the run
 *        and what to show
 */

import * as fs from 'fs';
import * as path from 'path';
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';

import { openRunFromView, openRunHere, planRunOpen, runOpenShowOf, type RunOpenDeps } from '../runOpen.js';
import { configureWindowRequests, sendWindowRequest, takeWindowRequests } from '../../services/windowRequests.js';

const EXT = path.join(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261204_vscimpb209_or-')));
after(() => { configureWindowRequests(undefined, undefined); fs.rmSync(SANDBOX, { recursive: true, force: true }); });

interface FakeOptions { alive?: string[]; reloaded?: Record<string, string>; bring?: boolean; send?: boolean; current?: string; runs?: string[] }

function fakeDeps(o: FakeOptions = {}): RunOpenDeps & { log: string[] } {
    const log: string[] = [];
    let current = o.current ?? 'default';
    return {
        log,
        thisWindow: 'me',
        resolve: (windowId) => o.reloaded?.[windowId] ?? windowId,
        isAlive: (windowId) => (o.alive ?? []).includes(windowId),
        send: (windowId, run, show) => { log.push(`send ${windowId} ${run} ${show}`); return o.send ?? true; },
        bring: async (windowId) => { log.push(`bring ${windowId}`); return o.bring ?? true; },
        selectRun: (run) => {
            if (!(o.runs ?? ['default', 'chg1', 'chg2']).includes(run)) { return { ok: false, error: `the quest has no run "${run}"` }; }
            log.push(`select ${run}`);
            current = run;
            return { ok: true };
        },
        currentRun: () => current,
        showQuestion: async (run) => { log.push(`question ${run}`); },
        showQueue: async (run) => { log.push(`queue ${run}`); },
        notify: (message) => { log.push(`notice ${message}`); },
    };
}

describe('the RUNS chip opens its run', () => {
    test('RUOP-1: the plan', () => {
        assert.equal(runOpenShowOf('waiting for user'), 'question');
        for (const s of ['waiting for event', 'waiting on task', 'running', 'paused', 'idle', 'interrupted']) { assert.equal(runOpenShowOf(s), 'queue', s); }
        const alive = (id: string): boolean => id === 'live';
        assert.deepEqual(planRunOpen({ windowId: 'me', run: 'r', state: 'idle' }, 'me', (w) => w, alive), { here: true, target: 'me', show: 'queue', send: false });
        assert.deepEqual(planRunOpen({ windowId: 'live', run: 'r', state: 'waiting for user', quest: 'q' }, 'me', (w) => w, alive), { here: false, target: 'live', show: 'question', send: true });
        assert.deepEqual(planRunOpen({ windowId: 'old', run: 'r', state: 'running', quest: 'q' }, 'me', () => 'live', alive), { here: false, target: 'live', show: 'queue', send: true }, 'a reloaded window: its quest\'s live one');
        assert.deepEqual(planRunOpen({ windowId: 'old', run: 'r', state: 'running', quest: 'q' }, 'me', () => 'me', alive), { here: true, target: 'me', show: 'queue', send: false }, 'reloaded into this window');
        assert.deepEqual(planRunOpen({ windowId: 'dead', run: 'r', state: 'idle' }, 'me', (w) => w, alive), { here: false, target: 'dead', show: 'queue', send: false });
    });

    test('RUOP-2: a run of this window', async () => {
        const deps = fakeDeps();
        await openRunFromView({ windowId: 'me', run: 'chg1', state: 'waiting for user', quest: 'q' }, deps);
        assert.deepEqual(deps.log, ['select chg1', 'question chg1'], 'no window switch, no request');
        deps.log.length = 0;
        await openRunHere('chg1', 'queue', deps);
        assert.deepEqual(deps.log, ['queue chg1'], 'the current run: not selected again');
        deps.log.length = 0;
        assert.equal(await openRunHere('nope', 'queue', deps), false);
        assert.deepEqual(deps.log, ['notice RUNS: the quest has no run "nope"']);
    });

    test('RUOP-3: another window, and the fallback without a live window', async () => {
        const live = fakeDeps({ alive: ['w2'] });
        await openRunFromView({ windowId: 'w2', run: 'chg2', state: 'running', quest: 'q2' }, live);
        assert.deepEqual(live.log, ['send w2 chg2 queue', 'bring w2']);

        const reloaded = fakeDeps({ alive: ['w3'], reloaded: { old: 'w3' } });
        await openRunFromView({ windowId: 'old', run: 'chg2', state: 'waiting for user', quest: 'q2' }, reloaded);
        assert.deepEqual(reloaded.log, ['send w3 chg2 question', 'bring w3'], 'the reloaded window, by its quest');

        const silent = fakeDeps({ alive: [] });
        await openRunFromView({ windowId: 'w4', run: 'chg2', state: 'idle', quest: 'q2' }, silent);
        assert.deepEqual(silent.log, ['bring w4', 'notice That window does not answer: pick run chg2 there yourself.'], 'no request; still to the front');

        const gone = fakeDeps({ alive: [], bring: false });
        await openRunFromView({ windowId: 'w5', run: 'chg2', state: 'idle' }, gone);
        assert.deepEqual(gone.log, ['bring w5', 'notice That window is gone (closed, or not answering): run chg2 cannot be opened there.']);

        const stuck = fakeDeps({ alive: ['w6'], bring: false });
        await openRunFromView({ windowId: 'w6', run: 'chg2', state: 'idle', quest: 'q6' }, stuck);
        assert.deepEqual(stuck.log, ['send w6 chg2 queue', 'bring w6', 'notice Run chg2 is selected in its window (q6); switch to that window.']);
    });

    test('RUOP-4: the openRun request through the channel', () => {
        configureWindowRequests(SANDBOX, 'runs-view');
        assert.equal(sendWindowRequest('target', { type: 'openRun', run: 'chg1', show: 'question' }), true);
        assert.equal(sendWindowRequest('target', { type: 'openRun', run: 'chg2', show: 'queue' }), true);
        configureWindowRequests(SANDBOX, 'target');
        const taken: string[] = [];
        const done = takeWindowRequests({ answerAsk: () => false, resumeRun: () => false, openRun: (run, show) => { taken.push(`${run} ${show}`); return true; } });
        assert.equal(done, 2);
        assert.deepEqual(taken, ['chg1 question', 'chg2 queue']);
        assert.equal(takeWindowRequests({ answerAsk: () => false, resumeRun: () => false, openRun: () => true }), 0, 'taken once');
    });
});
