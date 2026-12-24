/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The issue buttons and the issue's mechanical path (collab_execution 11_cex2; services/issueActions.ts), against a
 * stubbed issuekit, GitHub provider and the candidates write path over a memory store (_issueWorld.ts).
 *
 *   IA-1  Accept: the issue item through :accept (the report marked by issuekit), the candidate in the owning product's
 *         candidates group (the issue's text, category, root cause, source, correlation ids) and :link
 *   IA-2  a duplicate: one named by the analysis and one already filed for the same report are linked, no second candidate
 *   IA-3  a repository holding two products: asked, the analysis's product first; no one to ask, cancelled, unknown product
 *   IA-4  Reject: the reason to :reject; without a reason refused
 *   IA-5  Analyse and decide: one process queued into `planning` on an evaluation todo; several asked; none disabled
 *   IA-6  the status menu: the user's moves from the facet, each its issuekit command; resolved asks the fix
 *   IA-7  New issue: :new and its candidate
 *   IA-8  Start emergency release: started with the candidate in its change set, called off back to the candidates;
 *         an agent refused, declined, no release start
 *   IA-9  Open in release planning
 *   IA-10 Verify: issuekit's result; tests it cannot link confirmed from your own check, or refused
 *   IA-11 the closing steps per change item after delivery: an internal issue closed, a report awaiting confirmation
 *         with its confirmation todo; not delivered, no delivery record, not confirmed, a failing verify
 *   IA-12 the reporter's answer: Confirmed closes; Not fixed reopens and files a new candidate referencing the change item
 *   IA-13 the 14-day close: silent refused before the due date, closed as fixed when the due date rings
 *   IA-14 a regression: reopening an issue a change item took files a new candidate referencing it
 *   IA-15 ACCEPTED ISSUES' Analyse: the process queued into `planning` on the issue item itself (no evaluation todo),
 *         `issue-input` = `item`; several processes asked, none refused; an archived or ended issue refused
 *   IA-16 reviseIssueCandidate: category and root cause revised in the candidate's data; a missing candidate filed and
 *         linked; another product moves the item, withdraws the old candidate and files one there; withdraw; a taken
 *         candidate (a change item) and wrong proposals refused, nothing changed
 *   IA-17 forwardReport: `issuekit :forward` to the quest named or picked (the other quests offered); again changes
 *         nothing; an unknown quest, the same quest, nobody to ask, a cancelled pick and an accepted report refused
 *   IA-18 a reopen whose regression candidate is refused: the move is done, the answer names why the candidate was not
 *         filed (`regressionCandidateError`), and the button's line says so
 *   IA-19 a product move whose new candidate is refused: the item has moved and its old candidate is withdrawn, and the
 *         answer says so (`action: moved`, `withdrawn`) with why no candidate was filed (`candidateError`)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    acceptReport, analyseIssue, analyseReport, forwardReport, reviseIssueCandidate, callOffEmergency, canAnalyse, changeItemNumber, closingSteps, confirmationTodoOf, issueIdFromOutput,
    issueMoves, moveArgs, moveIssue, newIssue, onConfirmationDue, openInReleasePlanning, recordConfirmation, rejectReport,
    startEmergencyRelease, verifyIssue,
} from '../issueActions';
import { candidatesFile, groupOf, todoOf, flowOf, type Rec } from './_candidatesWorld';
import { ISSUE_FACET, issueRow, issueWorld, type IssueWorld } from './_issueWorld';
import { runIssueButton } from '../../handlers/issueButtons';
import { sendTodoReminders, type DueReminderPort, type ReminderTodo } from '../todoDueReminders';

const codeOf = (r: { ok: boolean; code?: string }): string | undefined => (r.ok ? undefined : r.code);
const candidateRecord = (w: IssueWorld, ref: string): Rec => todoOf(w.cw, ref.split('/')[0], ref.split('/')[1])!;

/** An accepted report with its candidate taken by the change item of tom_uam@1.0.1 (as a release's planning does). */
async function taken(w: IssueWorld, report = 'o/uam#17', status = 'testing'): Promise<string> {
    const r = await acceptReport(w.ports, { quest: 'uam', report });
    assert.ok(r.ok);
    const row = issueRow(w, r.issue);
    row.changeItems = ['tom_uam@1.0.1#CI-3'];
    row.status = status;
    return r.issue;
}

describe('the issue buttons (11_cex2)', () => {
    test('IA-1: Accept writes the issue item, the report\'s marks and the candidate', async () => {
        const w = issueWorld();
        const r = await acceptReport(w.ports, { quest: 'uam', report: 'o/uam#17', category: 'F', rootCause: 'F3', severity: 'high' });
        assert.ok(r.ok);
        assert.deepEqual([r.issue, r.product, r.already, r.duplicate], ['UAM-alqaab', 'tom_uam', false, false]);
        assert.deepEqual(w.calls[0], [':accept', 'o/uam#17', '--quest', 'uam', '--product', 'tom_uam', '--severity', 'high']);
        assert.deepEqual(w.labels['o/uam#17'], ['tom-issue:UAM-alqaab'], 'issuekit labels the report');
        assert.match(w.comments[0].body, /Accepted as UAM-alqaab/);
        // The candidate: in the product's candidates group, accepted (own quest), category F with its root cause.
        const cand = candidatesFile(w.cw, 'uam').find((t) => String(t.id).startsWith('req_'))!;
        assert.equal(r.candidate, `uam/${cand.id}`);
        assert.deepEqual(groupOf(w.cw, 'uam', 'tom_uam').comprised_of, [cand.id]);
        assert.deepEqual([cand.title, cand.product, cand.internal_correlation_id, cand.origin_correlation_id], ['UAM-alqaab: Login fails on empty password', 'tom_uam', 'UAM-alqaab', 'o/uam#17']);
        assert.match(String(cand.description), /accepted issue uam\/UAM-alqaab, from the report o\/uam#17 \(https:\/\/github\.com\/o\/uam\/issues\/17\)/);
        assert.match(String(cand.description), /^> The login page crashes\.$/m, 'the issue\'s text quoted');
        assert.match(String(cand.description), /Source: issue:o\/uam#17\./);
        assert.match(String(cand.description), /DONE WHEN/);
        const flow = flowOf(cand, 'candidate', 'tom_uam')!;
        assert.equal(flow.status, 'accepted');
        assert.deepEqual(flow.variables, { category: 'F', reason: 'an accepted issue', rootCause: 'F3', source: 'issue:o/uam#17' });
        // Recorded on the item.
        assert.deepEqual(w.calls[1], [':link', 'UAM-alqaab', '--candidate', `uam/${cand.id}`]);
        assert.equal(issueRow(w, 'UAM-alqaab').candidate, `uam/${cand.id}`);
        // Wrong proposals are refused before anything runs.
        const before = w.calls.length;
        assert.equal(codeOf(await acceptReport(w.ports, { quest: 'uam', report: 'o/uam#18', category: 'A' })), 'invalidCategory');
        assert.equal(codeOf(await acceptReport(w.ports, { quest: 'uam', report: 'o/uam#18', category: 'D', rootCause: 'F1' })), 'rootCauseWithoutF');
        assert.equal(codeOf(await acceptReport(w.ports, { quest: 'uam', report: 'o/uam#18', rootCause: 'F9' })), 'invalidRootCause');
        assert.equal(codeOf(await acceptReport(w.ports, { quest: 'uam', report: 'uam 18' })), 'invalidReport');
        assert.equal(w.calls.length, before);
        assert.equal(issueIdFromOutput('Accepted o/r#1 as TC-alfkqd (quest q)'), 'TC-alfkqd');
        assert.equal(issueIdFromOutput('Created issue TC-alfkqä: A title'), 'TC-alfkqä');
    });

    test('IA-2: a duplicate is linked, no second candidate', async () => {
        const w = issueWorld();
        const first = await acceptReport(w.ports, { quest: 'uam', report: 'o/uam#17' });
        assert.ok(first.ok);
        // The analysis names the candidate with the same cause.
        const dup = await acceptReport(w.ports, { quest: 'uam', report: 'o/uam#18', duplicateOf: first.candidate });
        assert.ok(dup.ok);
        assert.deepEqual([dup.candidate, dup.duplicate], [first.candidate, true]);
        assert.equal(candidatesFile(w.cw, 'uam').filter((t) => String(t.id).startsWith('req_')).length, 1, 'no second candidate');
        assert.equal(issueRow(w, dup.issue).candidate, first.candidate);
        // A candidate that became a change item is linked as the change item.
        const rec = candidateRecord(w, first.candidate!);
        rec.change_item = 'tom_uam@1.0.1#CI-2';
        const second = await acceptReport(w.ports, { quest: 'uam', report: 'o/both#3', product: 'tom_uam', duplicateOf: first.candidate });
        assert.ok(second.ok);
        assert.deepEqual(w.calls[w.calls.length - 1], [':link', second.issue, '--change-item', 'tom_uam@1.0.1#CI-2']);
        // The same report accepted again: issuekit answers its id, and the candidate filed for it is linked.
        const again = await acceptReport(w.ports, { quest: 'uam', report: 'o/uam#17' });
        assert.ok(again.ok);
        assert.deepEqual([again.issue, again.already, again.duplicate], [first.issue, true, true]);
        assert.equal(candidatesFile(w.cw, 'uam').filter((t) => String(t.id).startsWith('req_')).length, 1);
        assert.equal(codeOf(await acceptReport(w.ports, { quest: 'uam', report: 'o/uam#18', duplicateOf: 'uam/nothing' })), 'unknownDuplicate');
    });

    test('IA-3: a repository holding two products asks which owns the report', async () => {
        const w = issueWorld();
        w.picks.push('tom_uam_web');
        const r = await acceptReport(w.ports, { quest: 'uam', report: 'o/both#3', proposedProduct: 'tom_uam_web' });
        assert.ok(r.ok);
        assert.equal(r.product, 'tom_uam_web');
        assert.match(w.asked[0], /Which product of uam owns the report from o\/both\? \[tom_uam_web \| tom_uam\]/, 'the analysis\'s product first');
        assert.equal(w.calls[0][5], 'tom_uam_web');
        assert.equal((groupOf(w.cw, 'uam', 'tom_uam_web').comprised_of as string[]).length, 1, 'filed in that product\'s candidates group');
        // Cancelled: nothing accepted.
        const w2 = issueWorld();
        assert.equal(codeOf(await acceptReport(w2.ports, { quest: 'uam', report: 'o/both#3' })), 'cancelled');
        assert.equal(w2.calls.length, 0);
        // Nobody to ask (an agent's tool call): the product is needed.
        delete w2.ports.ask;
        const needed = await acceptReport(w2.ports, { quest: 'uam', report: 'o/both#3' });
        assert.equal(codeOf(needed), 'productNeeded');
        assert.match((needed as { error: string }).error, /tom_uam, tom_uam_web/);
        assert.equal(codeOf(await acceptReport(w2.ports, { quest: 'uam', report: 'o/both#3', product: 'tom_core' })), 'unknownProduct');
        assert.ok((await acceptReport(w2.ports, { quest: 'uam', report: 'o/both#3', product: 'tom_uam' })).ok);
    });

    test('IA-4: Reject', async () => {
        const w = issueWorld();
        assert.deepEqual(await rejectReport(w.ports, { report: 'o/uam#18', reason: 'Works as designed.' }), { ok: true, report: 'o/uam#18' });
        assert.deepEqual(w.calls, [[':reject', 'o/uam#18', '--reason', 'Works as designed.']]);
        assert.equal(codeOf(await rejectReport(w.ports, { report: 'o/uam#18', reason: ' ' })), 'missingReason');
        assert.equal(w.calls.length, 1);
    });

    test('IA-5: Analyse and decide with one, several and no process', async () => {
        const w = issueWorld();
        const one = await analyseReport(w.ports, { quest: 'uam', report: 'o/uam#17', title: 'Login fails', url: 'https://github.com/o/uam/issues/17' });
        assert.ok(one.ok);
        assert.deepEqual([one.process, one.todo, one.item], ['issue_evaluation', 'uam/isseval_alon-uam-17', 'q-1']);
        assert.deepEqual(w.queued[0], { process: { id: 'issue_evaluation', todo: 'isseval_alon-uam-17', input: { kind: 'issue', issue: 'o/uam#17' }, variables: { 'issue-input': 'report' } }, run: 'planning' });
        const todo = todoOf(w.cw, 'uam', 'isseval_alon-uam-17')!;
        assert.deepEqual([todo.title, todo.status, todo.tags, todo.origin_correlation_id], ['Evaluate the report o/uam#17: Login fails', 'not-started', ['issue-evaluation'], 'o/uam#17']);
        assert.match(String(todo.description), /DONE WHEN the report is accepted/);
        assert.deepEqual(w.asked, [], 'one process: nothing asked');
        // Several: asked each time.
        w.processes.push({ id: 'issue_triage', name: 'Issue triage' });
        w.picks.push('Issue triage');
        const several = await analyseReport(w.ports, { quest: 'uam', report: 'o/uam#18' });
        assert.ok(several.ok);
        assert.equal(several.process, 'issue_triage');
        assert.match(w.asked[0], /The process that evaluates o\/uam#18 \[Issue evaluation \| Issue triage\]/);
        assert.equal(codeOf(await analyseReport(w.ports, { quest: 'uam', report: 'o/both#3' })), 'cancelled');
        // None: the button is disabled.
        w.processes = [];
        assert.equal(canAnalyse(w.ports), false);
        assert.equal(codeOf(await analyseReport(w.ports, { quest: 'uam', report: 'o/both#3' })), 'noProcess');
        assert.equal(w.queued.length, 2);
        // The evaluation's Accept files the candidate: its evaluation todo (which carries the report's id) is no duplicate.
        const accepted = await acceptReport(w.ports, { quest: 'uam', report: 'o/uam#17' });
        assert.ok(accepted.ok);
        assert.equal(accepted.duplicate, false);
    });

    test('IA-6: the status menu', async () => {
        assert.deepEqual(issueMoves(ISSUE_FACET, 'new').map((m) => m.to), ['analyzed', 'assigned', 'duplicate', 'wontfix']);
        assert.deepEqual(issueMoves(ISSUE_FACET, 'resolved').map((m) => m.to), ['closed'], 'resolved → new is the tool\'s only');
        assert.deepEqual(issueMoves(ISSUE_FACET, 'closed'), [{ to: 'new', label: 'New', reopen: true }]);
        assert.deepEqual(issueMoves(undefined, 'new'), []);
        assert.deepEqual(moveArgs('X-a', 'resolved', { fix: 'Null check' }), [':resolve', 'X-a', '--fix', 'Null check', '--by', 'user']);
        assert.deepEqual(moveArgs('X-a', 'assigned'), [':status', 'X-a', 'assigned', '--by', 'user']);
        assert.deepEqual(moveArgs('X-a', 'verifying'), [':verify', 'X-a']);
        assert.deepEqual(moveArgs('X-a', 'duplicate', { of: 'X-b' }), [':duplicate', 'X-a', '--of', 'X-b', '--by', 'user']);
        const w = issueWorld();
        const a = await acceptReport(w.ports, { quest: 'uam', report: 'o/uam#17' });
        assert.ok(a.ok);
        assert.deepEqual(await moveIssue(w.ports, { quest: 'uam', issue: a.issue, to: 'analyzed' }), { ok: true, issue: a.issue, to: 'analyzed' });
        assert.equal(issueRow(w, a.issue).status, 'analyzed');
        assert.equal(codeOf(await moveIssue(w.ports, { quest: 'uam', issue: a.issue, to: 'resolved' })), 'missingFix');
        assert.equal(codeOf(await moveIssue(w.ports, { quest: 'uam', issue: a.issue, to: 'closed' })), 'issuekit', 'issuekit refuses a move the flow does not have');
        assert.equal(codeOf(await moveIssue(w.ports, { quest: 'uam', issue: 'UAM-nothing', to: 'closed' })), 'unknownIssue');
    });

    test('IA-7: New issue', async () => {
        const w = issueWorld();
        w.picks.push('tom_uam');
        const r = await newIssue(w.ports, { quest: 'uam', title: 'Cache grows forever', text: 'Memory rises.', category: 'D' });
        assert.ok(r.ok);
        assert.deepEqual(w.calls[0], [':new', 'Cache grows forever', '--quest', 'uam', '--product', 'tom_uam', '--symptom', 'Memory rises.']);
        const cand = candidateRecord(w, r.candidate!);
        assert.deepEqual([flowOf(cand, 'candidate', 'tom_uam')!.variables!.category, flowOf(cand, 'candidate', 'tom_uam')!.variables!.source, cand.origin_correlation_id], ['D', `issue:uam/${r.issue}`, undefined]);
        assert.equal(issueRow(w, r.issue).candidate, r.candidate);
        assert.equal(codeOf(await newIssue(w.ports, { quest: 'uam', title: '' })), 'missingTitle');
    });

    test('IA-8: Start emergency release, started and called off', async () => {
        const w = issueWorld();
        assert.equal(codeOf(await startEmergencyRelease(w.ports, { quest: 'uam', by: 'agent', report: 'o/uam#17' })), 'userOnly');
        assert.equal(codeOf(await startEmergencyRelease(w.ports, { quest: 'uam', by: 'tool', report: 'o/uam#17' })), 'userOnly');
        w.confirms.push(false);
        assert.equal(codeOf(await startEmergencyRelease(w.ports, { quest: 'uam', by: 'user', report: 'o/uam#17' })), 'declined');
        assert.equal(w.calls.length, 0, 'declined: nothing accepted');
        // Started from INCOMING: accepted first, the candidate straight into the emergency's change set.
        w.confirms.push(true);
        const r = await startEmergencyRelease(w.ports, { quest: 'uam', by: 'user', report: 'o/uam#17', category: 'F' });
        assert.ok(r.ok);
        assert.equal(r.release, 'tom_uam@1.0.1');
        assert.equal(w.calls[0][0], ':accept');
        assert.deepEqual(w.started, [{ quest: 'uam', product: 'tom_uam', kind: 'emergency', candidate: r.candidate, issue: r.issue }]);
        const set = candidatesFile(w.cw, 'uam').find((t) => t.group_kind === 'change_set' && t.release === 'tom_uam@1.0.1')!;
        const candId = r.candidate.split('/')[1];
        assert.deepEqual(set.comprised_of, [candId]);
        assert.ok(!(groupOf(w.cw, 'uam', 'tom_uam').comprised_of as string[]).includes(candId), 'out of the candidates');
        // Called off in its containment: back to the candidates group.
        const off = callOffEmergency(w.ports, { release: 'tom_uam@1.0.1', candidate: r.candidate });
        assert.ok(off.ok);
        assert.deepEqual(set.comprised_of, []);
        assert.ok((groupOf(w.cw, 'uam', 'tom_uam').comprised_of as string[]).includes(candId));
        assert.equal(codeOf(callOffEmergency(w.ports, { release: 'tom_uam@1.0.1', candidate: r.candidate })), 'notInChangeSet');
        // From ACCEPTED: the existing issue and its candidate.
        w.confirms.push(true);
        const again = await startEmergencyRelease(w.ports, { quest: 'uam', by: 'user', issue: r.issue });
        assert.ok(again.ok);
        assert.equal(again.candidate, r.candidate);
        // No release start registered.
        delete w.ports.startRelease;
        assert.equal(codeOf(await startEmergencyRelease(w.ports, { quest: 'uam', by: 'user', issue: r.issue })), 'noReleaseStart');
    });

    test('IA-9: Open in release planning', async () => {
        const w = issueWorld();
        const a = await acceptReport(w.ports, { quest: 'uam', report: 'o/uam#17' });
        assert.ok(a.ok);
        assert.deepEqual(await openInReleasePlanning(w.ports, { quest: 'uam', issue: a.issue }), { ok: true, product: 'tom_uam@uam', candidate: a.candidate });
        assert.deepEqual(w.planning, [{ product: 'tom_uam@uam', candidate: a.candidate }]);
        issueRow(w, a.issue).candidate = undefined;
        assert.equal(codeOf(await openInReleasePlanning(w.ports, { quest: 'uam', issue: a.issue })), 'noCandidate');
    });

    test('IA-10: Verify', async () => {
        const w = issueWorld();
        const id = await taken(w);
        const ok = await verifyIssue(w.ports, { quest: 'uam', issue: id });
        assert.deepEqual(ok, { ok: true, issue: id, result: `${id}: testing → verifying` });
        // A language issuekit cannot link: it says so, and you confirm from your own check.
        issueRow(w, id).status = 'testing';
        w.unlinked = true;
        w.confirms.push(true);
        const own = await verifyIssue(w.ports, { quest: 'uam', issue: id });
        assert.ok(own.ok);
        assert.equal(own.confirmedByUser, true);
        assert.match(w.asked[0], /issuekit cannot link the tests of UAM-alqaab: .*no project with the id UAMAPP/);
        assert.deepEqual(w.calls[w.calls.length - 1].slice(0, 5), [':status', id, 'verifying', '--by', 'user']);
        assert.equal(issueRow(w, id).status, 'verifying');
        issueRow(w, id).status = 'testing';
        w.confirms.push(false);
        assert.equal(codeOf(await verifyIssue(w.ports, { quest: 'uam', issue: id })), 'unlinked');
        assert.equal(issueRow(w, id).status, 'testing');
    });

    test('IA-11: the closing steps per change item after delivery', async () => {
        const w = issueWorld();
        const outside = await taken(w, 'o/uam#17');
        const internal = await newIssue(w.ports, { quest: 'uam', title: 'Internal one', product: 'tom_uam' });
        assert.ok(internal.ok);
        Object.assign(issueRow(w, internal.issue), { changeItems: ['tom_uam@1.0.1#CI-4'], status: 'testing' });
        const undelivered = await taken(w, 'o/uam#18');
        issueRow(w, undelivered).changeItems = ['tom_uam@1.0.1#CI-9'];
        assert.equal(codeOf(await closingSteps(w.ports, { quest: 'uam', release: 'tom_uam@1.0.1' })), 'noDeliveryRecord');
        w.delivered['tom_uam@1.0.1'] = ['CHI-ITEM-3', 'CHI-ITEM-4'];
        w.confirms.push(true, true);
        const r = await closingSteps(w.ports, { quest: 'uam', release: 'tom_uam@1.0.1' });
        assert.ok(r.ok);
        const by = Object.fromEntries(r.steps.map((s) => [s.issue, s]));
        // The report from outside: resolved, the fix commented, awaiting confirmation, the confirmation todo.
        assert.equal(by[outside].outcome, 'awaitingConfirmation');
        assert.equal(issueRow(w, outside).status, 'resolved', 'resolved while the reporter is asked');
        assert.ok(w.labels['o/uam#17'].includes('awaiting-confirmation'));
        assert.match(w.comments[w.comments.length - 1].body, /delivered by the change item tom_uam@1\.0\.1#CI-3\. Please confirm/);
        const todo = confirmationTodoOf(w.ports, 'uam', outside)!;
        assert.equal(by[outside].confirmationTodo, `uam/${String(todo.entry.id)}`);
        assert.deepEqual([todo.entry.user_action, todo.entry.due, todo.entry.tags, todo.entry.origin_correlation_id, todo.entry.product], [true, '2026-12-31', ['issue-confirmation'], 'o/uam#17', 'tom_uam']);
        assert.match(String(todo.entry.description), /DONE WHEN/);
        // The internal issue: resolved and closed.
        assert.equal(by[internal.issue].outcome, 'closed');
        assert.equal(issueRow(w, internal.issue).status, 'closed');
        // Not delivered: reported, untouched.
        assert.deepEqual([by[undelivered].outcome, issueRow(w, undelivered).status], ['notDelivered', 'testing']);
        // The confirmations were asked of the user (human-only), each naming its change item.
        assert.equal(w.asked.filter((a) => /Do you confirm the fix\?/.test(a)).length, 2);
        // Run again: the resolved and closed ones are passed.
        const again = await closingSteps(w.ports, { quest: 'uam', release: 'tom_uam@1.0.1' });
        assert.ok(again.ok);
        assert.deepEqual(again.steps.map((s) => s.issue), [undelivered]);
        // Your confirmation still open, a verify that fails.
        const w2 = issueWorld();
        const a = await taken(w2, 'o/uam#17');
        w2.delivered['tom_uam@1.0.1'] = ['CHI-ITEM-3'];
        w2.confirms.push(false);
        const open = await closingSteps(w2.ports, { quest: 'uam', release: 'tom_uam@1.0.1' });
        assert.ok(open.ok);
        assert.equal(open.steps[0].outcome, 'notConfirmed');
        assert.equal(issueRow(w2, a).status, 'verifying');
        issueRow(w2, a).status = 'assigned';
        const failing = await closingSteps(w2.ports, { quest: 'uam', release: 'tom_uam@1.0.1' });
        assert.ok(failing.ok);
        assert.equal(failing.steps[0].outcome, 'verifyFailed');
        assert.equal(changeItemNumber('tom_uam@1.0.1#CI-12'), '12');
        assert.equal(changeItemNumber('CHI-ITEM-7'), '7');
    });

    test('IA-12: the reporter confirms, or says it is not fixed', async () => {
        const closedWorld = async (): Promise<{ w: IssueWorld; id: string }> => {
            const w = issueWorld();
            const id = await taken(w, 'o/uam#17');
            w.delivered['tom_uam@1.0.1'] = ['CHI-ITEM-3'];
            w.confirms.push(true);
            assert.ok((await closingSteps(w.ports, { quest: 'uam', release: 'tom_uam@1.0.1' })).ok);
            return { w, id };
        };
        const a = await closedWorld();
        const ok = await recordConfirmation(a.w.ports, { quest: 'uam', issue: a.id, answer: 'confirmed' });
        assert.deepEqual(ok, { ok: true, issue: a.id, answer: 'confirmed' });
        assert.equal(issueRow(a.w, a.id).status, 'closed', 'closing the issue closes the report (the mirror)');
        assert.ok(!a.w.labels['o/uam#17'].includes('awaiting-confirmation'));
        const todo = todoOf(a.w.cw, 'uam', 'isscnf_alon-uam-alqaab')!;
        assert.equal(todo.status, 'completed');
        assert.match(String(todo.notes), /Confirmed by the reporter/);
        assert.equal(codeOf(await recordConfirmation(a.w.ports, { quest: 'uam', issue: a.id, answer: 'confirmed' })), 'noConfirmation');

        const b = await closedWorld();
        assert.equal(codeOf(await recordConfirmation(b.w.ports, { quest: 'uam', issue: b.id, answer: 'notFixed' })), 'missingQuote');
        const nf = await recordConfirmation(b.w.ports, { quest: 'uam', issue: b.id, answer: 'notFixed', quote: 'Still crashes with spaces.' });
        assert.ok(nf.ok);
        assert.equal(issueRow(b.w, b.id).status, 'new', 'reopened');
        assert.deepEqual(b.w.calls.find((c) => c[0] === ':reopen'), [':reopen', b.id, '--by', 'tool', '--note', 'Not fixed, the reporter: Still crashes with spaces.']);
        assert.ok(!b.w.labels['o/uam#17'].includes('awaiting-confirmation'), 'the report set back');
        const cand = candidateRecord(b.w, nf.candidate!);
        assert.match(String(cand.title), /UAM-alqaab again:/);
        assert.match(String(cand.description), /references the change item tom_uam@1\.0\.1#CI-3: the reporter says it is not fixed: Still crashes with spaces\./);
        assert.deepEqual(flowOf(cand, 'candidate', 'tom_uam')!.variables!.rootCause, 'F2');
        assert.equal(candidatesFile(b.w.cw, 'uam').filter((t) => String(t.id).startsWith('req_')).length, 2, 'the new one beside the first');
        assert.equal(issueRow(b.w, b.id).candidate, nf.candidate);
    });

    test('IA-13: the 14-day close', async () => {
        const w = issueWorld();
        const id = await taken(w, 'o/uam#17');
        w.delivered['tom_uam@1.0.1'] = ['CHI-ITEM-3'];
        w.confirms.push(true);
        assert.ok((await closingSteps(w.ports, { quest: 'uam', release: 'tom_uam@1.0.1' })).ok);
        assert.equal(codeOf(await recordConfirmation(w.ports, { quest: 'uam', issue: id, answer: 'silent' })), 'notDue');
        // The due date rings through the todo reminders: the report is closed as fixed.
        w.today = '2026-12-31';
        const todo = todoOf(w.cw, 'uam', 'isscnf_alon-uam-alqaab')!;
        const rang: string[] = [];
        const port: DueReminderPort = {
            readTodos: () => [todo as unknown as ReminderTodo],
            markReminded: () => true,
            notify: () => undefined,
            dueRang: async (quest, t) => { rang.push(t.id); return onConfirmationDue(w.ports, quest, t as never); },
        };
        const sent = await sendTodoReminders(port, ['uam'], new Date('2026-12-31T10:00:00'));
        assert.deepEqual(sent.failed, []);
        assert.deepEqual(rang, ['isscnf_alon-uam-alqaab']);
        assert.equal(issueRow(w, id).status, 'closed');
        assert.deepEqual(w.calls[w.calls.length - 1], [':close', id, '--by', 'tool', '--note', 'No answer from the reporter within 14 days: closed as fixed']);
        assert.match(w.comments[w.comments.length - 1].body, /closed as fixed\. Reopen it/);
        assert.equal(todo.status, 'completed');
        // Reopenable: closed → new by the user.
        assert.ok(issueMoves(ISSUE_FACET, 'closed').some((m) => m.to === 'new' && m.reopen));
        // Another todo's due date sets nothing off.
        assert.equal(await onConfirmationDue(w.ports, 'uam', { id: 'own1', tags: [] }), undefined);
    });

    test('IA-14: a regression files a new candidate referencing the change item', async () => {
        const w = issueWorld();
        const id = await taken(w, 'o/uam#17', 'closed');
        const r = await moveIssue(w.ports, { quest: 'uam', issue: id, to: 'new' });
        assert.ok(r.ok);
        assert.ok(r.regressionCandidate);
        const cand = candidateRecord(w, r.regressionCandidate!);
        assert.match(String(cand.description), /references the change item tom_uam@1\.0\.1#CI-3: a regression/);
        assert.equal(flowOf(cand, 'candidate', 'tom_uam')!.variables!.category, 'F');
    });

    test('IA-15: Analyse on an accepted issue item', async () => {
        const w = issueWorld();
        const a = await acceptReport(w.ports, { quest: 'uam', report: 'o/uam#17' });
        assert.ok(a.ok);
        const todosBefore = (w.cw.files.uam['todos.uam.todo.yaml'] ?? []).length;
        const r = await analyseIssue(w.ports, { quest: 'uam', issue: a.issue });
        assert.deepEqual(r, { ok: true, item: 'q-1', todo: `uam/${a.issue}`, process: 'issue_evaluation' });
        // The process item: on the issue item itself, the issue id as its input, issue-input = item.
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the run parameter's name
        assert.deepEqual(w.queued[0], { process: { id: 'issue_evaluation', todo: a.issue, input: { kind: 'issue', issue: a.issue }, variables: { 'issue-input': 'item' } }, run: 'planning' });
        assert.equal((w.cw.files.uam['todos.uam.todo.yaml'] ?? []).length, todosBefore, 'no evaluation todo');
        // Several processes: asked each time.
        w.processes.push({ id: 'issue_triage', name: 'Issue triage' });
        w.picks.push('Issue triage');
        const picked = await analyseIssue(w.ports, { quest: 'uam', issue: a.issue });
        assert.ok(picked.ok);
        assert.equal(picked.process, 'issue_triage');
        assert.match(w.asked[w.asked.length - 1], new RegExp(`The process that evaluates ${a.issue}`));
        // None: the button is disabled, the call refused.
        w.processes = [];
        assert.equal(codeOf(await analyseIssue(w.ports, { quest: 'uam', issue: a.issue })), 'noProcess');
        w.processes = [{ id: 'issue_evaluation', name: 'Issue evaluation' }];
        issueRow(w, a.issue).status = 'closed';
        assert.equal(codeOf(await analyseIssue(w.ports, { quest: 'uam', issue: a.issue })), 'ended');
        issueRow(w, a.issue).status = 'new';
        issueRow(w, a.issue).archived = true;
        assert.equal(codeOf(await analyseIssue(w.ports, { quest: 'uam', issue: a.issue })), 'archived');
        assert.equal(codeOf(await analyseIssue(w.ports, { quest: 'uam', issue: 'UAM-nothing' })), 'unknownIssue');
        assert.equal(w.queued.length, 2);
    });

    test('IA-16: reviseIssueCandidate', async () => {
        const w = issueWorld();
        const a = await acceptReport(w.ports, { quest: 'uam', report: 'o/uam#17', category: 'F', rootCause: 'F3' });
        assert.ok(a.ok);
        const dataOf = (ref: string, product = 'tom_uam'): Record<string, string> | undefined => flowOf(candidateRecord(w, ref), 'candidate', product)?.variables;
        // Revise: D drops the root cause (F only).
        assert.deepEqual(await reviseIssueCandidate(w.ports, { quest: 'uam', issue: a.issue, category: 'D' }), { ok: true, issue: a.issue, action: 'revised', product: 'tom_uam', candidate: a.candidate });
        assert.deepEqual([dataOf(a.candidate!)!.category, dataOf(a.candidate!)!.rootCause], ['D', undefined]);
        assert.equal((await reviseIssueCandidate(w.ports, { quest: 'uam', issue: a.issue, category: 'D' }) as { action: string }).action, 'unchanged');
        const revised = await reviseIssueCandidate(w.ports, { quest: 'uam', issue: a.issue, category: 'F', rootCause: 'F2' });
        assert.ok(revised.ok);
        assert.deepEqual([dataOf(a.candidate!)!.category, dataOf(a.candidate!)!.rootCause], ['F', 'F2']);
        // Wrong proposals refused, nothing changed.
        const calls = w.calls.length;
        assert.equal(codeOf(await reviseIssueCandidate(w.ports, { quest: 'uam', issue: a.issue, category: 'A' })), 'invalidCategory');
        assert.equal(codeOf(await reviseIssueCandidate(w.ports, { quest: 'uam', issue: a.issue, category: 'B', rootCause: 'F1' })), 'rootCauseWithoutF');
        assert.equal(codeOf(await reviseIssueCandidate(w.ports, { quest: 'uam', issue: a.issue, product: 'tom_core' })), 'unknownProduct');
        assert.equal(w.calls.length, calls);
        assert.deepEqual([dataOf(a.candidate!)!.category, dataOf(a.candidate!)!.rootCause], ['F', 'F2']);
        // Another product: the item moves, the old candidate is withdrawn, a new one filed there and linked.
        const moved = await reviseIssueCandidate(w.ports, { quest: 'uam', issue: a.issue, product: 'tom_uam_web' });
        assert.ok(moved.ok, JSON.stringify(moved));
        assert.deepEqual([moved.action, moved.product, moved.withdrawn], ['moved', 'tom_uam_web', a.candidate]);
        assert.deepEqual(w.calls.find((c) => c[0] === ':move-issue'), [':move-issue', a.issue, '--product', 'tom_uam_web']);
        assert.equal(flowOf(candidateRecord(w, a.candidate!), 'candidate', 'tom_uam')!.status, 'withdrawn');
        assert.ok((groupOf(w.cw, 'uam', 'tom_uam_web').comprised_of as string[]).includes(moved.candidate!.split('/')[1]));
        assert.deepEqual([dataOf(moved.candidate!, 'tom_uam_web')!.category, dataOf(moved.candidate!, 'tom_uam_web')!.rootCause], ['F', 'F2'], 'its category and root cause go with it');
        assert.equal(issueRow(w, a.issue).candidate, moved.candidate);
        // Withdraw (a duplicate), then nothing left to withdraw.
        const wd = await reviseIssueCandidate(w.ports, { quest: 'uam', issue: a.issue, withdraw: true });
        assert.deepEqual(wd, { ok: true, issue: a.issue, action: 'withdrawn', withdrawn: moved.candidate });
        assert.equal(flowOf(candidateRecord(w, moved.candidate!), 'candidate', 'tom_uam_web')!.status, 'withdrawn');
        assert.equal((await reviseIssueCandidate(w.ports, { quest: 'uam', issue: a.issue, withdraw: true }) as { action: string }).action, 'unchanged');
        // An item without a candidate gets one, linked.
        w.issues.push({ id: 'UAM-alqzzb', title: 'Internal, no candidate', product: 'tom_uam', status: 'new', severity: 'normal', archived: false, file: 'issues.tom_uam.uam.todo.yaml', changeItems: [], tests: [] });
        const filed = await reviseIssueCandidate(w.ports, { quest: 'uam', issue: 'UAM-alqzzb', category: 'B' });
        assert.ok(filed.ok);
        assert.equal(filed.action, 'filed');
        assert.equal(issueRow(w, 'UAM-alqzzb').candidate, filed.candidate);
        assert.equal(dataOf(filed.candidate!)!.category, 'B');
        // A candidate a release has taken: refused, nothing changed.
        issueRow(w, 'UAM-alqzzb').changeItems = ['tom_uam@1.0.1#CI-5'];
        const before = JSON.stringify(dataOf(filed.candidate!));
        const taken = await reviseIssueCandidate(w.ports, { quest: 'uam', issue: 'UAM-alqzzb', category: 'D' });
        assert.equal(codeOf(taken), 'taken');
        assert.match((taken as { error: string }).error, /change item tom_uam@1\.0\.1#CI-5/);
        assert.equal(JSON.stringify(dataOf(filed.candidate!)), before);
        assert.equal(codeOf(await reviseIssueCandidate(w.ports, { quest: 'uam', issue: 'UAM-nothing', category: 'D' })), 'unknownIssue');
    });

    test('IA-17: forwardReport', async () => {
        const w = issueWorld();
        assert.deepEqual(await forwardReport(w.ports, { quest: 'uam', report: 'o/uam#18', to: 'core' }), { ok: true, report: 'o/uam#18', to: 'core', already: false });
        assert.deepEqual(w.calls[0], [':forward', 'o/uam#18', '--quest', 'core']);
        assert.deepEqual(w.labels['o/uam#18'], ['tom-quest:core']);
        assert.match(w.comments[w.comments.length - 1].body, /Forwarded to quest core/);
        assert.equal((await forwardReport(w.ports, { quest: 'uam', report: 'o/uam#18', to: 'core' }) as { already: boolean }).already, true);
        // Picked among the other quests; the analysis passed on.
        w.picks.push('web');
        const picked = await forwardReport(w.ports, { quest: 'uam', report: 'o/uam#18', analysis: '/ws/analysis.md' });
        assert.ok(picked.ok);
        assert.equal(picked.to, 'web');
        assert.match(w.asked[w.asked.length - 1], /forwarded to \[core \| web\]/, 'this quest is not offered');
        assert.deepEqual(w.calls[w.calls.length - 1], [':forward', 'o/uam#18', '--quest', 'web', '--analysis', '/ws/analysis.md']);
        assert.deepEqual(w.labels['o/uam#18'], ['tom-quest:web'], 'the label replaced');
        // Refused.
        const calls = w.calls.length;
        assert.equal(codeOf(await forwardReport(w.ports, { quest: 'uam', report: 'o/uam#18', to: 'nowhere' })), 'unknownQuest');
        assert.equal(codeOf(await forwardReport(w.ports, { quest: 'uam', report: 'o/uam#18', to: 'uam' })), 'sameQuest');
        assert.equal(codeOf(await forwardReport(w.ports, { quest: 'uam', report: 'uam 18', to: 'core' })), 'invalidReport');
        assert.equal(codeOf(await forwardReport(w.ports, { quest: 'uam', report: 'o/uam#18' })), 'cancelled', 'no pick');
        assert.equal(w.calls.length, calls);
        const a = await acceptReport(w.ports, { quest: 'uam', report: 'o/uam#17' });
        assert.ok(a.ok);
        assert.equal(codeOf(await forwardReport(w.ports, { quest: 'uam', report: 'o/uam#17', to: 'core' })), 'issuekit', 'issuekit refuses an accepted report');
        delete w.ports.ask;
        assert.equal(codeOf(await forwardReport(w.ports, { quest: 'uam', report: 'o/uam#18' })), 'questNeeded');
    });

    test('IA-18: a reopen whose regression candidate is refused', async () => {
        const w = issueWorld();
        const id = await taken(w, 'o/uam#17', 'closed');
        // The regression candidate's id is taken already: the candidates write path refuses it.
        const row = issueRow(w, id);
        const clash = `req_alon-${`${id} again: ${row.title}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)}`;
        w.cw.files.uam['todos.uam.todo.yaml'].push({ id: clash, title: 'In the way', status: 'not-started', description: 'x' });
        const r = await moveIssue(w.ports, { quest: 'uam', issue: id, to: 'new' });
        assert.ok(r.ok, JSON.stringify(r));
        assert.equal(issueRow(w, id).status, 'new', 'the reopen is done');
        assert.equal(r.regressionCandidate, undefined);
        assert.match(String(r.regressionCandidateError), /idRefused|already/, 'why the regression candidate was not filed');
        issueRow(w, id).status = 'closed';
        const line = await runIssueButton({ ports: w.ports, input: async () => undefined }, 'uam', { type: 'move', id, to: 'new' });
        assert.equal(line.ok, true);
        assert.match(line.text, new RegExp(`${id} moved to new; the regression candidate was not filed: `));
    });

    test('IA-19: a product move whose new candidate is refused names the state it leaves', async () => {
        const w = issueWorld();
        const a = await acceptReport(w.ports, { quest: 'uam', report: 'o/uam#17', category: 'F', rootCause: 'F3' });
        assert.ok(a.ok);
        // The new candidate's id is taken already: the candidates write path refuses it after the move.
        const row = issueRow(w, a.issue);
        const clash = `req_alon-${`${a.issue} in tom_uam_web: ${row.title}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)}`;
        w.cw.files.uam['todos.uam.todo.yaml'].push({ id: clash, title: 'In the way', status: 'not-started', description: 'x' });
        const r = await reviseIssueCandidate(w.ports, { quest: 'uam', issue: a.issue, product: 'tom_uam_web' });
        assert.ok(r.ok, JSON.stringify(r));
        assert.deepEqual([r.action, r.product, r.withdrawn, r.candidate], ['moved', 'tom_uam_web', a.candidate, undefined]);
        assert.match(String(r.candidateError), /idRefused|already/, 'why no candidate was filed');
        assert.match(String(r.candidateError), new RegExp(`moved to tom_uam_web.*${a.candidate}.*withdrawn`), 'the state left behind');
        assert.deepEqual(w.calls.find((c) => c[0] === ':move-issue'), [':move-issue', a.issue, '--product', 'tom_uam_web'], 'the move is done');
        assert.equal(flowOf(candidateRecord(w, a.candidate!), 'candidate', 'tom_uam')!.status, 'withdrawn', 'the old candidate is withdrawn');
    });
});
