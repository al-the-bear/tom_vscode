/**
 * Proceed, one flow (src/handlers/processProceedFlow.ts; the idea remote_control, part-queue), with a fake page host
 * and a fake store, under the vscode stub; and the user-step refusal of confirmProcessAction
 * (src/services/processActionService.ts `userStepRefusal`).
 *
 *   PPF-1 the step still running: refused with the PROCESS view's text, nothing moved
 *   PPF-2 an item of the step failed: on a phone a pick — Move on moves on, Repeat drops the marker and goes on,
 *         Cancel does nothing; at the desk the modal (deskChoice), never the pick
 *   PPF-3 a decision: on a phone the options as a pick and the one tapped taken; dismissed: nothing; at the desk the
 *         Decide… dialog
 *   PPF-4 the user's own step: confirmed through the host with the desk's text, then moved with `confirmed`;
 *         declined (or the phone's ask cancelled after five minutes): nothing moved
 *   PPF-5 a plain step: the run bar queues it ("<label> queued" as a status note); the PROCESS view opens its action
 *         page; a refused queueing is said
 *   PPF-6 confirmProcessAction's check: a user step refused without `confirmed`, allowed with it; another step not
 *   PPF-7 wiring: the PROCESS view's Proceed and the queue editor's run bar both go through proceedWithHost
 */

import * as fs from 'fs';
import * as path from 'path';
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { proceedWithHost, type ProceedFlowDeps } from '../processProceedFlow.js';
import { userStepRefusal, USER_STEP_REFUSAL } from '../../services/processActionService.js';
import { EMPTY_PROCESS_STATE, type ProcessDefinition } from '../../utils/processDefinition.js';
import type { PageHost, PageNotifyLevel, PagePickRequest } from '../../utils/pageHost.js';

type Answer = { pick?: string | undefined; confirm?: boolean };

/** A fake page host: what it was told and asked; answers as told. */
function host(kind: 'vscode' | 'remote', answer: Answer = {}) {
    const notes: Array<[PageNotifyLevel, string]> = [];
    const picks: string[][] = [];
    const confirms: Array<{ title: string; text: string; confirmLabel: string }> = [];
    const h: PageHost = {
        origin: kind === 'vscode' ? { kind: 'vscode' } : { kind: 'remote', deviceId: 'd1', deviceName: 'iPhone' },
        post: () => true,
        notify: (level, text) => { notes.push([level, text]); },
        pick: async <T>(r: PagePickRequest<T>) => { picks.push(r.items.map((i) => i.label)); const row = r.items.find((i) => i.value === (answer.pick as unknown as T)); return row ? { ...row } : undefined; },
        input: async () => undefined,
        confirm: async (r) => { confirms.push(r); return answer.confirm === true; },
    };
    return { h, notes, picks, confirms };
}

/** A fake store and queue. */
function store(over: Partial<ProceedFlowDeps> = {}) {
    const calls: string[] = [];
    const deps: ProceedFlowDeps = {
        stepRun: () => undefined,
        dropHeldStep: async (run) => { calls.push(`drop ${run}`); },
        moveOnFromHeldStep: async (run) => { calls.push(`moveOn ${run}`); return { ok: true, queued: false, label: 'Go on to review' }; },
        decisionOptions: () => undefined,
        takeDecision: async (label, run) => { calls.push(`take ${label} ${run}`); return { ok: true, queued: false, label }; },
        decideAtDesk: async (run) => { calls.push(`desk decide ${run}`); return { ok: true, queued: false, label: 'Repeat' }; },
        userStep: () => null,
        proceed: async (run, confirmed) => { calls.push(`proceed ${run}${confirmed ? ' confirmed' : ''}`); return { ok: true, queued: true, label: 'Proceed to draft' }; },
        deskChoice: async (_m, _d, buttons) => { calls.push(`desk choice ${buttons.join(' | ')}`); return buttons[1]; },
        ...over,
    };
    return { deps, calls };
}

const RUNNING = { left: 2, held: false, move: { label: 'Go on to review', to: 'p1 › review' } };
const HELD = { ...RUNNING, held: true };

describe('Proceed, one flow', () => {
    test('PPF-1: the step still running', async () => {
        const s = store({ stepRun: () => RUNNING });
        const p = host('remote');
        const outcome = await proceedWithHost('r1', p.h, s.deps, 'queue');
        assert.deepEqual(outcome, { cancelled: true, text: 'The step is still running — 2 item(s) left in the queue; the process moves to p1 › review when they are done.' });
        assert.deepEqual(p.notes, [['info', 'The step is still running — 2 item(s) left in the queue; the process moves to p1 › review when they are done.']]);
        assert.deepEqual(s.calls, []);
    });

    test('PPF-2: an item of the step failed', async () => {
        const moveOn = store({ stepRun: () => HELD });
        const phone = host('remote', { pick: 'Move on (Go on to review)' });
        assert.deepEqual(await proceedWithHost('r1', phone.h, moveOn.deps, 'queue'), { ok: true, text: 'Go on to review' });
        assert.deepEqual(phone.picks, [['Repeat the step', 'Move on (Go on to review)', 'Cancel']]);
        assert.deepEqual(moveOn.calls, ['moveOn r1']);

        const repeat = store({ stepRun: () => HELD });
        await proceedWithHost('r1', host('remote', { pick: 'Repeat the step' }).h, repeat.deps, 'queue');
        assert.deepEqual(repeat.calls, ['drop r1', 'proceed r1'], 'the marker dropped, the prompt queued again');

        const cancel = store({ stepRun: () => HELD });
        assert.deepEqual(await proceedWithHost('r1', host('remote', { pick: 'cancel' }).h, cancel.deps, 'queue'), { cancelled: true });
        assert.deepEqual(cancel.calls, []);

        const desk = store({ stepRun: () => HELD });
        const d = host('vscode');
        await proceedWithHost('r1', d.h, desk.deps, 'actionPage');
        assert.deepEqual(d.picks, [], 'the desk keeps its modal');
        assert.deepEqual(desk.calls, ['desk choice Repeat the step | Move on (Go on to review)', 'moveOn r1']);
    });

    test('PPF-3: a decision', async () => {
        const s = store({ decisionOptions: () => ['Repeat', 'Go on'] });
        const phone = host('remote', { pick: 'Go on' });
        assert.deepEqual(await proceedWithHost('r1', phone.h, s.deps, 'queue'), { ok: true, text: 'Decided: Go on' });
        assert.deepEqual(phone.picks, [['Repeat', 'Go on']]);
        assert.deepEqual(s.calls, ['take Go on r1']);
        const dismissed = store({ decisionOptions: () => ['Repeat', 'Go on'] });
        assert.deepEqual(await proceedWithHost('r1', host('remote').h, dismissed.deps, 'queue'), { cancelled: true });
        assert.deepEqual(dismissed.calls, []);
        const desk = store({ decisionOptions: () => ['Repeat', 'Go on'] });
        assert.deepEqual(await proceedWithHost('r1', host('vscode').h, desk.deps, 'actionPage'), { ok: true, text: 'Repeat' });
        assert.deepEqual(desk.calls, ['desk decide r1']);
    });

    test('PPF-4: the user\'s own step', async () => {
        const step = { message: 'User action: Review the draft', detail: 'This step is done by you…\n\nBy confirming, I hereby confirm that I have done it; the process then moves on.', confirm: 'Confirm done' };
        const yes = store({ userStep: () => step });
        const phone = host('remote', { confirm: true });
        assert.deepEqual(await proceedWithHost('r1', phone.h, yes.deps, 'queue'), { ok: true, text: 'Proceed to draft' });
        assert.deepEqual(phone.confirms, [{ title: step.message, text: step.detail, confirmLabel: 'Confirm done' }], 'the desk\'s text');
        assert.deepEqual(yes.calls, ['proceed r1 confirmed']);
        const no = store({ userStep: () => step });
        assert.deepEqual(await proceedWithHost('r1', host('remote', { confirm: false }).h, no.deps, 'queue'), { cancelled: true }, 'declined, or cancelled after five minutes');
        assert.deepEqual(no.calls, []);
    });

    test('PPF-5: a plain step', async () => {
        const s = store();
        const bar = host('remote');
        assert.deepEqual(await proceedWithHost('r1', bar.h, s.deps, 'queue'), { ok: true, text: 'Proceed to draft queued' });
        assert.deepEqual(bar.notes, [['status', 'Proceed to draft queued']]);
        const page = store({ openActionPage: () => { page.calls.push('action page'); } });
        assert.deepEqual(await proceedWithHost('r1', host('vscode').h, page.deps, 'actionPage'), { ok: true });
        assert.deepEqual(page.calls, ['action page']);
        const refused = store({ proceed: async () => ({ ok: false, error: 'the quest has no run "r9"' }) });
        assert.deepEqual(await proceedWithHost('r9', host('remote').h, refused.deps, 'queue'), { ok: false, error: 'the quest has no run "r9"' });
    });

    test('PPF-6: confirmProcessAction refuses an unconfirmed user step', () => {
        const def: ProcessDefinition = { id: 'p', phases: [{ id: 'a', steps: [{ id: 'draft', prompt: 'Write.' }, { id: 'review', userAction: true }] }] };
        const at = (step: string) => ({ ...EMPTY_PROCESS_STATE, process: 'p', phase: 'a', phaseIteration: 1, step, stepIteration: 1 });
        assert.equal(userStepRefusal(def, at('review'), false), USER_STEP_REFUSAL);
        assert.equal(USER_STEP_REFUSAL, 'a user step: Proceed it in the PROCESS view');
        assert.equal(userStepRefusal(def, at('review'), true), undefined, 'confirmed');
        assert.equal(userStepRefusal(def, at('draft'), false), undefined, 'an agent\'s step');
    });

    test('PPF-7: wiring', () => {
        const src = (rel: string) => fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', rel), 'utf8');
        assert.match(src('handlers/processPanel-handler.ts'), /await proceedWithHost\(run, createWebviewPageHost\(this\.view!\), \{[\s\S]*?\}, 'actionPage'\)/);
        assert.match(src('handlers/queueEditor-handler.ts'), /proceedWithHost\(run, host, liveProceedFlowDeps\(_ctx\), 'queue'\)/);
        assert.match(src('services/processActionService.ts'), /proceed: \(\) => confirmProcessAction\('proceed', undefined, '', undefined, undefined, run, \{ confirmed: true \}\)/, 'Finish review round is the confirmation');
    });
});
