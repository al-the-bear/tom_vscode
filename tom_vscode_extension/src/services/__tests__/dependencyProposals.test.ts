/**
 * The proposals of a dependency update put to the user (services/dependencyProposals.ts), the ask stubbed.
 *
 *   DPQ-1 the question stands on its own: the entry, its provider, interface section and what needs it, each option
 *         with what it does, the recommendation; a question on text carries the side-by-side document (ours, theirs)
 *   DPQ-2 attended (night mode off, the process runs): asked without a timeout, the answer applied, the update run again
 *   DPQ-3 an answer that changes nothing (keep, ignore): recorded, nothing applied, no rerun
 *   DPQ-4 night mode: asked with the night wait; nobody answers: a question on text written at the interface section,
 *         a question on a todo into its decisions, each outcome saying where and why
 *   DPQ-5 written without asking: in night mode with the night wait 0, and when the release's process does not run
 *   DPQ-6 applying the answer fails, the ask closed without an answer: written
 *   DPQ-7 the helpers: the night wait from the configuration, the option of an ask reply, a proposal read from the plan
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    DEFAULT_NIGHT_ASK_MINUTES, nightAskMinutesOf, optionOfAskReply, parseProposal, proposalQuestion, resolveProposals,
    type AskOutcome, type DependencyProposal, type ProposalPorts, type ProposalQuestion,
} from '../dependencyProposals';

const TEXT: DependencyProposal = {
    kind: 'interfaceChanged', entry: 'DEP-3', todo: 'core/dep1', concerns: 'text', side: 'theirs',
    ours: 'fragment:\n  path: IIS/externalInterfaces/EIE-INTE-LST-4\nours: 1', theirs: 'fragment:\n  path: IIS/externalInterfaces/EIE-INTE-LST-4\ntheirs: 2',
    options: ['adopt', 'keep'], detail: 'the provider edited the body: a proposal for our interface',
};
const TODO: DependencyProposal = { kind: 'memberAdded', entry: 'DEP-3', todo: 'core/dep9', concerns: 'todo', ours: null, theirs: 'core/dep9', options: ['newEntry', 'addToEntry', 'ignore'], detail: 'a member was added' };
const FACTS = { title: 'The audit export endpoint', provider: 'PRV-PROV-1', interface: 'IIS/externalInterfaces/EIE-INTE-LST-4', features: ['FPE-ITEM-1'], changeItems: ['tom_uam@1.2.0#CHI-ITEM-2'] };

interface Calls {
    asked: Array<{ q: ProposalQuestion; timeout: number | undefined }>;
    applied: Array<[string, string]>;
    written: Array<{ kind: string; why: string; q: ProposalQuestion }>;
    reruns: number;
}

function ports(o: { night?: boolean; runs?: boolean; nightMinutes?: number; answer?: (p: DependencyProposal) => AskOutcome; applyFails?: boolean } = {}): { p: ProposalPorts; calls: Calls } {
    const calls: Calls = { asked: [], applied: [], written: [], reruns: 0 };
    return {
        calls,
        p: {
            facts: () => FACTS,
            processRuns: () => o.runs ?? true,
            nightMode: () => o.night ?? false,
            nightAskMinutes: () => o.nightMinutes ?? 45,
            ask: async (p, q, timeout) => { calls.asked.push({ q, timeout }); return o.answer ? o.answer(p) : { option: p.options[0] }; },
            apply: async (p, option) => {
                calls.applied.push([p.kind, option]);
                return o.applyFails ? { ok: false, error: 'the section is read-only' } : { ok: true, detail: `${option} done` };
            },
            writeQuestion: async (p, q, why) => {
                calls.written.push({ kind: p.kind, why, q });
                return { ok: true, where: p.concerns === 'text' ? `iis at ${FACTS.interface}, question ${q.id}` : `${p.theirs} (decisions)` };
            },
            rerun: async () => { calls.reruns++; return { ok: true, findings: 0, proposals: 0 }; },
        },
    };
}

describe('the proposals of a dependency update', () => {
    test('DPQ-1: the question stands on its own', () => {
        const q = proposalQuestion('tom_uam@1.2.0', TEXT, FACTS);
        assert.equal(q.id, 'DEPQ-3-interfaceChanged');
        for (const part of ['tom_uam@1.2.0 DEP-3', 'The audit export endpoint', 'PRV-PROV-1', FACTS.interface, 'FPE-ITEM-1', 'CHI-ITEM-2', 'the provider edited the body']) {
            assert.ok(q.text.includes(part), `the question names ${part}`);
        }
        assert.match(q.text, /\*\*Adopt their version\*\* \(recommended\): their interface is written into our integration specification/);
        assert.match(q.text, /\*\*Keep ours\*\*: nothing is written/);
        assert.equal(q.recommended, 'adopt');
        assert.ok(q.document, 'a document for a question on text');
        assert.match(q.document!, /## Ours\n\n```yaml\nfragment:[\s\S]*ours: 1\n```\n\n## Theirs\n\n```yaml\nfragment:[\s\S]*theirs: 2\n```/);
        const t = proposalQuestion('tom_uam@1.2.0', TODO, FACTS);
        assert.equal(t.document, undefined, 'a question on a todo has none');
        assert.deepEqual(t.options.map((x) => x.id), ['newEntry', 'addToEntry', 'ignore']);
        assert.match(t.text, /added the todo `core\/dep9`/);
    });

    test('DPQ-2: attended: asked without a timeout, applied, the update run again', async () => {
        const { p, calls } = ports();
        const r = await resolveProposals('tom_uam@1.2.0', [TEXT], p);
        assert.deepEqual(calls.asked.map((a) => a.timeout), [undefined], 'the ask waits for the answer');
        assert.deepEqual(calls.applied, [['interfaceChanged', 'adopt']]);
        assert.deepEqual(r.outcomes.map((o) => [o.outcome, o.option, o.asked, o.detail]), [['applied', 'adopt', true, 'adopt done']]);
        assert.equal(calls.reruns, 1);
        assert.deepEqual(r.rerun, { ok: true, findings: 0, proposals: 0 });
    });

    test('DPQ-3: keep and ignore change nothing', async () => {
        const { p, calls } = ports({ answer: (x) => ({ option: x.kind === 'memberAdded' ? 'ignore' : 'keep' }) });
        const r = await resolveProposals('tom_uam@1.2.0', [TEXT, TODO], p);
        assert.deepEqual(r.outcomes.map((o) => [o.outcome, o.option]), [['kept', 'keep'], ['kept', 'ignore']]);
        assert.deepEqual(calls.applied, []);
        assert.equal(calls.reruns, 0);
        assert.equal(r.rerun, undefined);
    });

    test('DPQ-4: night mode: the night wait, then written', async () => {
        const { p, calls } = ports({ night: true, answer: () => ({ timedOut: true }) });
        const r = await resolveProposals('tom_uam@1.2.0', [TEXT, TODO], p);
        assert.deepEqual(calls.asked.map((a) => a.timeout), [45, 45]);
        assert.deepEqual(r.outcomes.map((o) => [o.kind, o.outcome, o.where, o.timeoutMinutes]), [
            ['interfaceChanged', 'written', `iis at ${FACTS.interface}, question DEPQ-3-interfaceChanged`, 45],
            ['memberAdded', 'written', 'core/dep9 (decisions)', 45],
        ]);
        assert.ok(r.outcomes.every((o) => o.why === 'nobody answered within 45 minutes'));
        assert.deepEqual(calls.applied, []);
        assert.equal(calls.reruns, 0);
    });

    test('DPQ-5: written without asking', async () => {
        const night0 = ports({ night: true, nightMinutes: 0 });
        const a = await resolveProposals('tom_uam@1.2.0', [TEXT], night0.p);
        assert.deepEqual(night0.calls.asked, []);
        assert.deepEqual([a.outcomes[0].outcome, a.outcomes[0].asked], ['written', false]);
        assert.match(a.outcomes[0].why ?? '', /night mode is on and nightly asks are off/);
        const idle = ports({ runs: false });
        const b = await resolveProposals('tom_uam@1.2.0', [TODO], idle.p);
        assert.deepEqual(idle.calls.asked, []);
        assert.equal(b.outcomes[0].outcome, 'written');
        assert.match(b.outcomes[0].why ?? '', /process does not run/);
    });

    test('DPQ-6: a failed apply and a closed ask are written', async () => {
        const failing = ports({ applyFails: true });
        const r = await resolveProposals('tom_uam@1.2.0', [TEXT], failing.p);
        assert.deepEqual([r.outcomes[0].outcome, r.outcomes[0].option], ['written', 'adopt']);
        assert.match(r.outcomes[0].why ?? '', /applying "adopt" failed: the section is read-only/);
        assert.match(failing.calls.written[0].q.text, /could not be applied: the section is read-only/);
        assert.equal(failing.calls.reruns, 0);
        const closed = ports({ answer: () => ({ closed: true }) });
        const c = await resolveProposals('tom_uam@1.2.0', [TODO], closed.p);
        assert.deepEqual([c.outcomes[0].outcome, c.outcomes[0].why], ['written', 'the ask was closed without an answer']);
    });

    test('DPQ-7: the helpers', () => {
        assert.equal(nightAskMinutesOf(undefined), DEFAULT_NIGHT_ASK_MINUTES);
        assert.equal(nightAskMinutesOf(0), 0);
        assert.equal(nightAskMinutesOf(-3), 45);
        assert.equal(nightAskMinutesOf(90), 90);
        const reply = 'The answers, numbered like the questions:\n1. chose "Add it to this entry" (id dep-addToEntry)';
        assert.equal(optionOfAskReply(reply, ['newEntry', 'addToEntry', 'ignore']), 'addToEntry');
        assert.equal(optionOfAskReply('The user clicked the choice "Ignore it" (id dep-ignore, answer).', ['ignore']), 'ignore');
        assert.equal(optionOfAskReply('The user didn\'t answer.', ['ignore']), undefined);
        assert.deepEqual(parseProposal({ kind: 'todoDeleted', entry: 'DEP-2', todo: 'core/x', concerns: 'todo', ours: 'core/x', theirs: null, options: ['refile', 'markRefused'] })?.options, ['refile', 'markRefused']);
        assert.equal(parseProposal({ kind: 'other', entry: 'DEP-2' }), undefined);
    });
});
