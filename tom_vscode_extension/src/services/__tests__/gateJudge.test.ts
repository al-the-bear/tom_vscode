/**
 * The judge's rules (services/gateJudge.ts, collab_execution 03_cex6), with fake parts.
 *
 *   GJ-1 `${gate-decision}` per decidedBy: the user's buttons, the agent's result only; the gate a judge decides
 *   GJ-2 tomAi_decideGate: each refusal — no choice or reason, a caller that is not the deputy, a run at no gate, a
 *        gate marked for the user, no open decision, a choice not offered — nothing taken
 *   GJ-3 the decision: taken as the click, the section appended, the journal entry, the notification
 *   GJ-4 a failed judge does not hold its marker; any other failed item still does
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { decideGateImpl, decisionSection, gateDecisionUse, judgedGate, judgeSessionName, type DecideGateDeps } from '../gateJudge.js';
import { markerVerdict } from '../../utils/processMoveMarker.js';
import { EMPTY_PROCESS_STATE, type ProcessDefinition, type ProcessState } from '../../utils/processDefinition.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const DEF: ProcessDefinition = {
    id: 'gated',
    phases: [
        { id: 'p1', steps: [{ id: 'work' }], gate: { id: 'g1', prompt: 'Check the work.' } },
        { id: 'p2', steps: [{ id: 'more' }], gate: { id: 'g2', decidedBy: 'user' } },
    ],
};
const at = (phase: string, step: string, extra: Partial<ProcessState> = {}): ProcessState => ({ ...EMPTY_PROCESS_STATE, process: 'gated', phase, step, ...extra });

function fake(over: Partial<DecideGateDeps> = {}): DecideGateDeps & { calls: Json[] } {
    const calls: Json[] = [];
    const deps: DecideGateDeps & { calls: Json[] } = {
        calls,
        caller: () => ({ id: 'judge-1', run: 'r1', gateJudge: { markerId: 'm1' } }),
        position: () => ({ def: DEF, state: at('p1', 'g1'), where: 'P1 › G1' }),
        unavailable: () => undefined,
        options: () => ['Gate passed — go on to P2', 'Gate failed — run G1 again'],
        take: async (choice, run) => { calls.push(['take', choice, run]); return { ok: true, decided: choice, gate: 'P1 › G1', where: 'P2 › more' }; },
        append: (file, text) => { calls.push(['append', file, text]); return { ok: true }; },
        journal: (entry, run) => { calls.push(['journal', entry, run]); },
        notify: (title, message) => { calls.push(['notify', title, message]); },
        now: () => new Date(2026, 11, 9, 14, 5),
        ...over,
    };
    return deps;
}
const decide = async (deps: DecideGateDeps, input: Json): Promise<Json> => JSON.parse(await decideGateImpl(deps, input));
const GOOD = { choice: 'Gate passed — go on to P2', reason: 'All items pass.', resultFile: 'gates/G1.md' };

describe('the judge', () => {
    test('GJ-1: the gate decision per decidedBy', () => {
        assert.equal(gateDecisionUse(DEF, at('p1', 'g1')), 'gateDecisionAgent', 'unmarked: an agent decides');
        assert.equal(gateDecisionUse(DEF, at('p2', 'g2')), 'gateDecision', 'the user\'s buttons');
        assert.equal(gateDecisionUse(DEF, at('p1', 'work')), 'gateDecision', 'no gate: as before');
        assert.equal(judgedGate(DEF, at('p1', 'g1'))?.id, 'g1');
        assert.equal(judgedGate(DEF, at('p2', 'g2')), undefined, 'the user\'s gate has no judge');
        assert.equal(judgedGate(DEF, at('p1', 'g1', { decision: true })), undefined, 'at the decision already');
        assert.equal(judgeSessionName('r1'), 'judge@r1');
        assert.equal(judgeSessionName(undefined), 'judge@default');
    });

    test('GJ-2: refusals, nothing taken', async () => {
        const cases: Array<[Partial<DecideGateDeps>, Json, RegExp]> = [
            [{}, { reason: 'x' }, /`choice` is required/],
            [{}, { choice: 'x' }, /`reason` is required/],
            [{ caller: () => ({ id: 'gate-prompt', run: 'r1' }) }, GOOD, /only the decision's deputy decides a gate/],
            [{ caller: () => undefined }, GOOD, /only the decision's deputy/],
            [{ position: () => ({ def: DEF, state: at('p1', 'work'), where: 'P1 › work' }) }, GOOD, /run r1 is not at a gate/],
            [{ position: () => ({ def: DEF, state: at('p2', 'g2'), where: 'P2 › G2' }) }, GOOD, /the gate P2 › G2 is the user's \(decidedBy: user\)/],
            [{ unavailable: () => 'the gate\'s step is not running' }, GOOD, /no open decision at the gate: the gate's step is not running/],
            [{}, { ...GOOD, choice: 'Ship it' }, /does not offer "Ship it"; its choices: "Gate passed — go on to P2", "Gate failed — run G1 again"/],
            [{ take: async () => ({ ok: false, error: 'moved meanwhile' }) }, GOOD, /could not be taken: moved meanwhile/],
        ];
        for (const [over, input, error] of cases) {
            const deps = fake(over);
            const r = await decide(deps, input);
            assert.equal(r.ok, false);
            assert.match(r.error, error);
            assert.equal(deps.calls.filter((c) => c[0] !== 'take').length, 0, `${error}: nothing written`);
        }
    });

    test('GJ-3: the decision', async () => {
        const deps = fake();
        const r = await decide(deps, GOOD);
        assert.deepEqual(r, { ok: true, decided: GOOD.choice, gate: 'P1 › G1', where: 'P2 › more', appendedTo: 'gates/G1.md' });
        assert.deepEqual(deps.calls[0], ['take', GOOD.choice, 'r1'], 'the run of the judge item');
        assert.deepEqual(deps.calls[1], ['append', 'gates/G1.md', decisionSection(GOOD.choice, GOOD.reason, deps.now())]);
        assert.match(deps.calls[1][2], /^\n## Decision \(quality_assurance, 2026-12-09 14:05\)\n\n\*\*Choice:\*\* Gate passed — go on to P2\n\n\*\*Reason:\*\* All items pass\.\n$/);
        assert.match(deps.calls[2][1], /gate judged: Gate passed — go on to P2[\s\S]*- \*\*Gate:\*\* gated › P1 › G1[\s\S]*- \*\*By:\*\* the judge \(quality_assurance\)[\s\S]*- \*\*Reason:\*\* All items pass\.[\s\S]*- \*\*Run:\*\* r1/);
        assert.deepEqual(deps.calls[3], ['notify', 'Gate judged: P1 › G1', 'Gate passed — go on to P2 — All items pass. (run r1)']);
        const missing = await decide(fake({ append: () => ({ ok: false, error: 'no file x.md' }) }), { ...GOOD, resultFile: 'x.md' });
        assert.deepEqual([missing.ok, missing.appendError], [true, 'no file x.md'], 'the decision stands; the file problem is said');
    });

    test('GJ-4: a failed judge does not hold its marker', () => {
        const run = { quest: 'q', state: at('p1', 'g1'), proceedId: 'p-1' };
        const marker = { id: 'm1', status: 'pending', processRun: run, processMove: { kind: 'proceed' as const, label: 'Proceed', to: 'x' } };
        const prompt = { id: 'g', status: 'sent', processRun: run };
        assert.equal(markerVerdict([prompt, { id: 'j', status: 'pending', processRun: run, gateJudge: { markerId: 'm1' } }, marker], marker), 'wait', 'waits for its judge');
        assert.equal(markerVerdict([prompt, { id: 'j', status: 'error', processRun: run, gateJudge: { markerId: 'm1' } }, marker], marker), 'move', 'a failed judge: the decision is the user\'s');
        assert.equal(markerVerdict([{ ...prompt, status: 'error' }, marker], marker), 'held', 'a failed prompt still holds it');
    });
});
