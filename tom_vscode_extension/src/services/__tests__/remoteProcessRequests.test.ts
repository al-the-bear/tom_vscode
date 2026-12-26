/**
 * The process buttons a paired phone presses in the run's window (src/services/remoteProcessRequests.ts, the window
 * requests of src/services/windowRequests.ts; the idea remote_control, part-mdbrowser).
 *
 *   RPQ-1 takeProcessDecision: taken as Decide… takes it, the reply names where the process is; refused when the run
 *         is at no decision, when the decision does not offer the option, and when the move fails
 *   RPQ-2 finishReviewRound: refused when the run is not at a review; done with the summary; a decision after the
 *         review left open, its run, position and choices in `data.decision`; a failed round refused with its line
 *   RPQ-3 the window requests: `takeProcessDecision {run, label}` and `finishReviewRound {run}` reach their handlers
 *         and are answered with the reply (`detail`, `data`); a window without the handler answers `ok: false`;
 *         `answerAsk` with an `mdButton` response naming a device goes to `answerMdButton` (answered when the click's
 *         consequences are known), any other `answerAsk` to `answerAsk`
 */

import * as fs from 'fs';
import * as path from 'path';
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';

import { finishReviewRoundRequest, takeProcessDecisionRequest, type RemoteProcessDeps } from '../remoteProcessRequests.js';
import { configureWindowRequests, postWindowRequest, readRequestReply, takeWindowRequests, type WindowRequestHandlers } from '../windowRequests.js';

const EXT = path.join(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261226_03_rmc7_rpq-')));
after(() => { configureWindowRequests(undefined, undefined); fs.rmSync(SANDBOX, { recursive: true, force: true }); });

/** A run at a decision (`atDecision`) or a review, as the store and moves behave. */
function world(state: { atDecision?: boolean; atReview?: boolean; failTake?: boolean } = {}) {
    const taken: string[] = [];
    const deps: RemoteProcessDeps = {
        decisionUnavailable: () => (state.atDecision ? undefined : 'the process is not at a decision'),
        decisionOptions: () => ['Go on', 'Repeat'],
        takeDecision: async (label) => { if (state.failTake) { return { ok: false, error: 'the step still runs' }; } taken.push(label); state.atDecision = false; return { ok: true }; },
        where: () => 'p1 › refine',
        reviewUnavailable: () => (state.atReview ? undefined : 'the process is not at a review (a user-action step)'),
        finishReview: async () => ({ ok: true, confirmed: 'Confirm done', next: 'decision', where: 'p1 › review2 #1', open: true, options: ['Go on', 'Repeat'] }),
    };
    return { deps, taken };
}

describe('the process buttons from the phone', () => {
    test('RPQ-1: takeProcessDecision', async () => {
        const w = world({ atDecision: true });
        assert.deepEqual(await takeProcessDecisionRequest(w.deps, 'r1', 'Go on'), { ok: true, detail: 'Decided: Go on; the process is at p1 › refine.' });
        assert.deepEqual(w.taken, ['Go on']);
        assert.deepEqual(await takeProcessDecisionRequest(w.deps, 'r1', 'Go on'), { ok: false, error: 'the process is not at a decision' }, 'taken already');
        assert.deepEqual(await takeProcessDecisionRequest(world({ atDecision: true }).deps, 'r1', 'Stop'), { ok: false, error: 'the decision does not offer "Stop"' });
        assert.deepEqual(await takeProcessDecisionRequest(world({ atDecision: true, failTake: true }).deps, 'r1', 'Repeat'), { ok: false, error: 'the step still runs' });
    });

    test('RPQ-2: finishReviewRound', async () => {
        assert.deepEqual(await finishReviewRoundRequest(world().deps, 'r1'), { ok: false, error: 'the process is not at a review (a user-action step)' });
        const w = world({ atReview: true });
        assert.deepEqual(await finishReviewRoundRequest(w.deps, 'r1'), {
            ok: true,
            detail: 'The review is confirmed; the process is at a decision (p1 › review2 #1), left open for the phone: Go on / Repeat.',
            data: { decision: { run: 'r1', where: 'p1 › review2 #1', options: ['Go on', 'Repeat'] } },
        });
        w.deps.finishReview = async () => ({ ok: true, confirmed: 'Confirm done', next: 'queued', where: 'p1 › refine' });
        assert.deepEqual(await finishReviewRoundRequest(w.deps, 'r1'), { ok: true, detail: 'The review is confirmed; the process is at p1 › refine and its prompt is queued.' });
        w.deps.finishReview = async () => ({ ok: false, error: 'the step before the review could not be completed: gone' });
        assert.deepEqual(await finishReviewRoundRequest(w.deps, 'r1'), { ok: false, error: 'Finish review round failed: the step before the review could not be completed: gone' });
    });

    test('RPQ-3: the window requests and their replies', async () => {
        configureWindowRequests(SANDBOX, 'w2', 'q1');
        const w = world({ atDecision: true, atReview: true });
        const clicks: string[] = [];
        const handlers: WindowRequestHandlers = {
            answerAsk: (id) => { clicks.push(`ask ${id}`); return true; },
            answerMdButton: async (id, response) => { clicks.push(`md ${id} ${String(response.buttonId)} ${String(response.from)}`); return { ok: true, detail: 'Answered: Go', data: { x: 1 } }; },
            resumeRun: () => true,
            takeProcessDecision: (run, label) => takeProcessDecisionRequest(w.deps, run, label),
            finishReviewRound: (run) => finishReviewRoundRequest(w.deps, run),
        };
        const send = async (request: Parameters<typeof postWindowRequest>[1], h: WindowRequestHandlers = handlers) => {
            const handle = postWindowRequest('w2', request, { reply: true, watch: false })!;
            takeWindowRequests(h);
            for (let i = 0; i < 50; i++) {
                const reply = readRequestReply(handle);
                if (reply) { return reply; }
                await new Promise((r) => setTimeout(r, 10));
            }
            throw new Error('no reply');
        };
        const decided = await send({ type: 'takeProcessDecision', run: 'r1', label: 'Repeat' });
        assert.equal(decided.ok, true);
        assert.equal(decided.detail, 'Decided: Repeat; the process is at p1 › refine.');
        const review = await send({ type: 'finishReviewRound', run: 'r1' });
        assert.equal(review.ok, true);
        assert.deepEqual(review.data, { decision: { run: 'r1', where: 'p1 › review2 #1', options: ['Go on', 'Repeat'] } });
        const refused = await send({ type: 'takeProcessDecision', run: 'r1', label: 'Go on' });
        assert.deepEqual([refused.ok, refused.error], [false, 'the process is not at a decision']);
        const none = await send({ type: 'finishReviewRound', run: 'r1' }, { answerAsk: () => true, resumeRun: () => true });
        assert.equal(none.ok, false, 'a window without the handler');
        // A phone's click goes to answerMdButton and its reply carries the click's outcome; another answer to answerAsk.
        const md = await send({ type: 'answerAsk', id: 'mdask_1', response: { type: 'mdButton', buttonId: 'go', keepFile: true, from: 'iPhone' } });
        assert.deepEqual([md.ok, md.detail, md.data], [true, 'Answered: Go', { x: 1 }]);
        await send({ type: 'answerAsk', id: 'mdask_2', response: { type: 'mdButton', buttonId: 'go' } });
        await send({ type: 'answerAsk', id: 'q_3', response: { answer: 'yes' } });
        assert.deepEqual(clicks, ['md mdask_1 go iPhone', 'ask mdask_2', 'ask q_3']);
    });
});
