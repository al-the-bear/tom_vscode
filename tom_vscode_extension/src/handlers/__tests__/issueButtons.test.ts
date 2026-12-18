/**
 * The issue views' buttons (collab_execution 11_cex2; handlers/issueButtons.ts): a page's message to its action, with
 * the questions each asks first, over the issue buttons' memory world (services/__tests__/_issueWorld.ts).
 *
 *   IB-1 Accept asks the category and, for F, the root cause; a cancelled question changes nothing
 *   IB-2 Reject asks the reason; Analyse and decide queues the process; the emergency from INCOMING
 *   IB-4 Forward to quest…: the target quest picked, the report forwarded; cancelled: nothing
 *   IB-3 the status menu asks the fix and the duplicated issue; New issue asks title, text and proposal; Open in release
 *        planning; Verify answers its result line; Confirmed and Not fixed
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { askProposal, isIssueButton, runIssueButton, type IssueButtonDeps } from '../issueButtons';
import { issueRow, issueWorld, type IssueWorld } from '../../services/__tests__/_issueWorld';

function deps(w: IssueWorld, inputs: Array<string | undefined> = []): IssueButtonDeps & { prompts: string[] } {
    const prompts: string[] = [];
    return { ports: w.ports, prompts, input: async (prompt) => { prompts.push(prompt); return inputs.shift(); } };
}

describe('the issue buttons (11_cex2)', () => {
    test('IB-1: Accept asks the proposal', async () => {
        const w = issueWorld();
        w.picks.push('F', 'F2');
        const d = deps(w);
        const r = await runIssueButton(d, 'uam', { type: 'accept', repo: 'o/uam', number: 17 });
        assert.equal(r.ok, true);
        assert.match(r.text, /^o\/uam#17 accepted as UAM-alqaab; candidate uam\/req_alon-/);
        assert.match(w.asked[0], /proposed category/);
        assert.match(w.asked[1], /root cause of the defect \[Not known yet \| F1 — test not derived/);
        // Not known yet: no root cause; D: no second question.
        const w2 = issueWorld();
        w2.picks.push('F', 'Not known yet');
        assert.deepEqual(await askProposal(deps(w2)), { category: 'F' });
        w2.picks.push('D');
        assert.deepEqual(await askProposal(deps(w2)), { category: 'D' });
        // Cancelled: nothing runs.
        const w3 = issueWorld();
        const c = await runIssueButton(deps(w3), 'uam', { type: 'accept', repo: 'o/uam', number: 17 });
        assert.deepEqual(c, { ok: false, text: 'Cancelled: nothing was changed.' });
        assert.equal(w3.calls.length, 0);
        assert.equal(isIssueButton('accept'), true);
        assert.equal(isIssueButton('refresh'), false);
    });

    test('IB-2: Reject, Analyse and decide, an emergency from INCOMING', async () => {
        const w = issueWorld();
        const d = deps(w, ['Out of scope.', undefined]);
        assert.deepEqual(await runIssueButton(d, 'uam', { type: 'reject', repo: 'o/uam', number: 18 }), { ok: true, text: 'o/uam#18 rejected and closed.' });
        assert.deepEqual(w.calls[0], [':reject', 'o/uam#18', '--reason', 'Out of scope.']);
        assert.equal((await runIssueButton(d, 'uam', { type: 'reject', repo: 'o/uam', number: 18 })).ok, false, 'no reason: cancelled');
        const an = await runIssueButton(d, 'uam', { type: 'analyse', repo: 'o/uam', number: 17, title: 'Login fails' });
        assert.match(an.text, /issue_evaluation queued into the uam planning run on uam\/isseval_alon-uam-17/);
        w.processes = [];
        const off = await runIssueButton(d, 'uam', { type: 'analyse', repo: 'o/uam', number: 18 });
        assert.equal(off.ok, false);
        assert.match(off.text, /no issue-evaluation process/);
        w.picks.push('B');
        w.confirms.push(true);
        const em = await runIssueButton(d, 'uam', { type: 'emergency', repo: 'o/uam', number: 17 });
        assert.equal(em.ok, true, em.text);
        assert.match(em.text, /The emergency release tom_uam@1\.0\.1 started for UAM-alqaab/);
    });

    test('IB-3: the ACCEPTED and VERIFICATION buttons', async () => {
        const w = issueWorld();
        w.picks.push('F', 'Not known yet');
        await runIssueButton(deps(w), 'uam', { type: 'accept', repo: 'o/uam', number: 17 });
        const id = 'UAM-alqaab';
        // The status menu: duplicate asks the issue it duplicates.
        const d = deps(w, ['UAM-zzzzzz']);
        assert.deepEqual(await runIssueButton(d, 'uam', { type: 'move', id, to: 'duplicate' }), { ok: true, text: `${id} moved to duplicate.` });
        assert.match(d.prompts[0], /The issue UAM-alqaab duplicates/);
        assert.deepEqual(w.calls[w.calls.length - 1], [':duplicate', id, '--of', 'UAM-zzzzzz', '--by', 'user']);
        issueRow(w, id).status = 'verifying';
        assert.equal((await runIssueButton(deps(w), 'uam', { type: 'move', id, to: 'resolved' })).ok, false, 'no fix: cancelled');
        assert.deepEqual(await runIssueButton(deps(w, ['Empty check']), 'uam', { type: 'move', id, to: 'resolved' }), { ok: true, text: `${id} moved to resolved.` });
        // New issue: title, text, proposal.
        w.picks.push('D', 'tom_uam');
        const n = await runIssueButton(deps(w, ['Cache grows', '']), 'uam', { type: 'newIssue' });
        assert.match(n.text, /^Issue UAM-alqabb created; candidate uam\/req_alon-/);
        // Open in release planning.
        assert.deepEqual(await runIssueButton(deps(w), 'uam', { type: 'planning', id }), { ok: true, text: 'RELEASE PLANNING opened on tom_uam@uam.' });
        // Verify.
        issueRow(w, id).status = 'testing';
        assert.deepEqual(await runIssueButton(deps(w), 'uam', { type: 'verify', id }), { ok: true, text: `${id}: testing → verifying` });
        // Confirmed / Not fixed need a waiting confirmation.
        const c = await runIssueButton(deps(w), 'uam', { type: 'confirmation', id, answer: 'confirmed' });
        assert.equal(c.ok, false);
        assert.match(c.text, /waits for no reporter's confirmation/);
        assert.equal((await runIssueButton(deps(w), 'uam', { type: 'confirmation', id, answer: 'notFixed' })).ok, false, 'no quote: cancelled');
        assert.match((await runIssueButton(deps(w), 'uam', { type: 'nothing' })).text, /Unknown button/);
    });

    test('IB-4: Forward to quest…', async () => {
        const w = issueWorld();
        w.picks.push('core');
        const r = await runIssueButton(deps(w), 'uam', { type: 'forward', repo: 'o/uam', number: 18 });
        assert.deepEqual(r, { ok: true, text: "o/uam#18 forwarded to quest core: it leaves this list and shows in core's INCOMING ISSUES." });
        assert.deepEqual(w.calls[0], [':forward', 'o/uam#18', '--quest', 'core']);
        const c = await runIssueButton(deps(w), 'uam', { type: 'forward', repo: 'o/uam', number: 17 });
        assert.equal(c.ok, false);
        assert.equal(w.calls.length, 1, 'a cancelled pick forwards nothing');
        assert.equal(isIssueButton('forward'), true);
    });
});
