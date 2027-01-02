/* eslint-disable @typescript-eslint/naming-convention -- todo references (`core/m1`) as keys of the members' answers */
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
 *   DPQ-8 five members the provider added to one entry's group: one question listing every member (no ask per
 *         member), each member's choice applied, a choice for one member winning over the one for all
 *   DPQ-9 a proposal answered once is not asked again: not in a later update's answers of this window, not twice
 *         in one plan
 *   DPQ-10 one unattributable member: one question of its own (the members ask only for several); the members
 *         question stands on its own; the reply of a members ask read per member
 *   DPQ-11 (depq1) every kind, with a context: the short version first (the change, the section by heading and id
 *          chain, the decision, the recommendation with its reason), both versions rendered, the difference table,
 *          why it changed (or that nothing was found), the provider's state, each answer with what it does not do,
 *          and YAML only in the collapsed appendix; a proposal on a todo has the short version, the provider's state
 *          and the answers explained, no document; the port's context reaches the asked question
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    type ProposalContext,
    DEFAULT_NIGHT_ASK_MINUTES, memberOptionsOfAskReply, membersQuestion, nightAskMinutesOf, optionOfAskReply, parseProposal,
    proposalKey, proposalQuestion, resolveProposals,
    type AskOutcome, type DependencyProposal, type MembersQuestion, type ProposalPorts, type ProposalQuestion,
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
    askedMembers: MembersQuestion[];
    applied: Array<[string, string]>;
    /** The todo of each apply, in order. */
    appliedTodos: string[];
    written: Array<{ kind: string; why: string; q: ProposalQuestion }>;
    reruns: number;
}

function ports(o: {
    night?: boolean; runs?: boolean; nightMinutes?: number; answer?: (p: DependencyProposal) => AskOutcome; applyFails?: boolean;
    members?: (q: MembersQuestion) => Record<string, string>; memory?: Map<string, string>;
} = {}): { p: ProposalPorts; calls: Calls } {
    const calls: Calls = { asked: [], askedMembers: [], applied: [], appliedTodos: [], written: [], reruns: 0 };
    return {
        calls,
        p: {
            facts: () => FACTS,
            processRuns: () => o.runs ?? true,
            nightMode: () => o.night ?? false,
            nightAskMinutes: () => o.nightMinutes ?? 45,
            ask: async (p, q, timeout) => { calls.asked.push({ q, timeout }); return o.answer ? o.answer(p) : { option: p.options[0] }; },
            ...(o.members ? {
                askMembers: async (_ps, q) => { calls.askedMembers.push(q); return { options: o.members!(q) }; },
                titles: (todos) => Object.fromEntries(todos.map((t) => [t, `Title of ${t}`])),
            } : {}),
            ...(o.memory ? { answered: (k: string) => o.memory!.get(k), remember: (k: string, a: string) => { o.memory!.set(k, a); } } : {}),
            apply: async (p, option) => {
                calls.applied.push([p.kind, option]);
                calls.appliedTodos.push(p.todo ?? '');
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
        assert.match(q.text, /\*\*Adopt their version\*\* \(recommended: [^\n]*\): their interface is written into our integration specification/);
        assert.match(q.text, /\*\*Keep ours\*\*: nothing is written/);
        assert.equal(q.recommended, 'adopt');
        assert.ok(q.document, 'a document for a question on text');
        // Without a context the document says what it lacks; the raw extracts only in the collapsed appendix.
        assert.match(q.document!, /## Our section \(as filed\)\n\n\(not rendered\)\n\n## The provider's version\n\n\(not rendered\)/);
        assert.match(q.document!, /<details>\n<summary>The raw fragments[^\n]*<\/summary>\n\n\*\*Our section \(as filed\):\*\*\n\n```yaml\nfragment:[\s\S]*ours: 1\n```\n\n\*\*The provider's version:\*\*\n\n```yaml\nfragment:[\s\S]*theirs: 2\n```\n\n<\/details>/);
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
        assert.equal(parseProposal({ ...TODO, group: 'core/grp' })?.group, 'core/grp');
    });

    const member = (n: number): DependencyProposal => ({ ...TODO, todo: `core/m${n}`, theirs: `core/m${n}`, group: 'core/grp' });
    const five = [1, 2, 3, 4, 5].map(member);

    test('DPQ-8: five added members: one question, each member answered', async () => {
        const { p, calls } = ports({ members: () => ({ 'core/m1': 'addToEntry', 'core/m2': 'addToEntry', 'core/m3': 'ignore', 'core/m4': 'newEntry', 'core/m5': 'addToEntry' }) });
        const r = await resolveProposals('tom_uam@1.2.0', five, p);
        assert.equal(calls.askedMembers.length, 1, 'one question for the five');
        assert.deepEqual(calls.asked, [], 'no question per member');
        assert.deepEqual(calls.askedMembers[0].members.map((m) => m.todo), ['core/m1', 'core/m2', 'core/m3', 'core/m4', 'core/m5']);
        assert.deepEqual(r.outcomes.map((o) => [o.todo, o.outcome, o.option, o.question]), [
            ['core/m1', 'applied', 'addToEntry', 'DEPQ-3-memberAdded-members'],
            ['core/m2', 'applied', 'addToEntry', 'DEPQ-3-memberAdded-members'],
            ['core/m3', 'kept', 'ignore', 'DEPQ-3-memberAdded-members'],
            ['core/m4', 'applied', 'newEntry', 'DEPQ-3-memberAdded-members'],
            ['core/m5', 'applied', 'addToEntry', 'DEPQ-3-memberAdded-members'],
        ]);
        assert.deepEqual(calls.appliedTodos, ['core/m1', 'core/m2', 'core/m4', 'core/m5']);
        assert.equal(calls.reruns, 1, 'the update runs again once');
        // A member left without a choice is written as a question, the others applied.
        const partial = ports({ members: () => ({ 'core/m1': 'addToEntry' }) });
        const q = await resolveProposals('tom_uam@1.2.0', five.slice(0, 2), partial.p);
        assert.deepEqual(q.outcomes.map((o) => [o.todo, o.outcome]), [['core/m1', 'applied'], ['core/m2', 'written']]);
        assert.equal(q.outcomes[1].why, 'the answer names no option for this todo');
    });

    test('DPQ-9: answered once, not asked again', async () => {
        const memory = new Map<string, string>();
        const first = ports({ memory, members: () => ({ 'core/m1': 'ignore', 'core/m2': 'ignore' }) });
        await resolveProposals('tom_uam@1.2.0', [member(1), member(2), TEXT], first.p);
        assert.equal(first.calls.askedMembers.length, 1);
        assert.equal(first.calls.asked.length, 1);
        assert.equal(memory.get(proposalKey('tom_uam@1.2.0', member(1))), 'ignore');
        // The next update of this window brings the same proposals: none is asked.
        const again = ports({ memory, members: () => ({}) });
        const r = await resolveProposals('tom_uam@1.2.0', [member(1), member(2), TEXT], again.p);
        assert.deepEqual([again.calls.askedMembers.length, again.calls.asked.length], [0, 0]);
        assert.deepEqual(r.outcomes.map((o) => [o.outcome, o.option, o.asked]), [['answered', 'ignore', false], ['answered', 'ignore', false], ['answered', 'adopt', false]]);
        // The same proposal twice in one plan: one question.
        const twice = ports();
        const t = await resolveProposals('tom_uam@1.2.0', [TODO, { ...TODO }], twice.p);
        assert.deepEqual([twice.calls.asked.length, t.outcomes.length], [1, 1]);
    });

    test('DPQ-10: one member on its own; the members question; the members reply', async () => {
        const { p, calls } = ports({ members: () => ({}) });
        await resolveProposals('tom_uam@1.2.0', [member(1)], p);
        assert.deepEqual([calls.asked.length, calls.askedMembers.length], [1, 0], 'one member: its own question');
        const q = membersQuestion('tom_uam@1.2.0', five, FACTS, { 'core/m2': 'Windows keychain run' });
        assert.equal(q.id, 'DEPQ-3-memberAdded-members');
        for (const part of ['tom_uam@1.2.0 DEP-3', 'The audit export endpoint', 'added 5 todos to the group `core/grp`', '2. `core/m2` — Windows keychain run', 'PRV-PROV-1', FACTS.interface, '**Add it to this entry** (recommended: ', 'It does not change the todo', 'a choice for a todo wins']) {
            assert.ok(q.text.includes(part), `the question names ${part}`);
        }
        const reply = 'The answers, numbered like the questions:\n1. chose "All: Ignore it" (id dep-all-ignore)\n2. (no answer)\n3. chose "Add it to this entry" (id dep-m2-addToEntry)';
        assert.deepEqual(memberOptionsOfAskReply(reply, ['core/m1', 'core/m2', 'core/m3'], ['newEntry', 'addToEntry', 'ignore']), { 'core/m1': 'ignore', 'core/m2': 'addToEntry', 'core/m3': 'ignore' });
        assert.deepEqual(memberOptionsOfAskReply('The user didn\'t answer.', ['core/m1'], ['ignore']), {});
    });

    test('DPQ-11: every kind explains itself', async () => {
        const context: ProposalContext = {
            section: { heading: 'The audit export endpoint', idChain: 'IIS.EXIN.EIE-INTE-4' },
            before: { label: 'x', markdown: '###### <!--[EIE-INTE-4]--> The audit export endpoint\n\nThe export answers within 2 s.' },
            after: { label: 'y', markdown: '###### <!--[EIE-INTE-4]--> The audit export endpoint\n\nThe export answers within 5 s.' },
            differences: [{ field: '(the section) — content', old: 'The export answers within 2 s.', new: 'The export answers within 5 s.' }],
            reasons: { since: 'abc1234', revisions: [], questions: [{ id: 'DQ-7', topic: 'latency', answer: '(b) 5 s' }], commits: [{ sha: 'def5678', subject: 'DQ-7 answered' }] },
            provider: { todo: 'core/dep1', title: 'The audit export in tom_core', status: 'in-progress', flows: ['dependency-tracking: accepted'], completed: false },
        };
        const kinds: Array<[DependencyProposal['kind'], string[]]> = [
            ['bodyRefresh', ['send', 'keep']], ['interfaceChanged', ['adopt', 'keep']], ['negotiationOutcome', ['adopt', 'keep']],
        ];
        for (const [kind, options] of kinds) {
            const q = proposalQuestion('tom_uam@1.2.0', { ...TEXT, kind, options }, FACTS, context);
            const doc = q.document!;
            const [body, appendix] = doc.split('<details>');
            assert.match(body, /^# tom_uam@1\.2\.0 DEP-3: The audit export endpoint\n\n\*\*In short\.\*\* /, `${kind}: the short version first`);
            assert.match(body, /\*The audit export endpoint\* \(`IIS\.EXIN\.EIE-INTE-4`\) at `IIS\/externalInterfaces\/EIE-INTE-LST-4`\. Decide /, `${kind}: the section and the decision`);
            assert.match(body, /Recommended: \*\*[^*]+\*\* — /, `${kind}: the recommendation with its reason`);
            assert.match(body, /The export answers within 2 s\.[\s\S]*The export answers within 5 s\./, `${kind}: both versions rendered`);
            assert.match(body, /## The differences\n\n\| Field or passage \| [^|]+ \| [^|]+ \|\n\| --- \| --- \| --- \|\n\| \(the section\) — content \| The export answers within 2 s\. \| The export answers within 5 s\. \|/, `${kind}: the table`);
            assert.match(body, /## Why it changed[\s\S]*\*\*DQ-7\*\* — latency: \(b\) 5 s[\s\S]*`def5678` DQ-7 answered/, `${kind}: the reason`);
            assert.match(body, /## The provider's state\n\n- \*\*Todo:\*\* `core\/dep1` — The audit export in tom_core\n- \*\*Status:\*\* in-progress/, `${kind}: the provider`);
            for (const o of q.options) { assert.match(body, new RegExp(`- \\*\\*${o.label}\\*\\*[^\\n]*\\. It does not `), `${kind}: ${o.id} says what it does not do`); }
            assert.doesNotMatch(body, /```yaml|^fragment:$/m, `${kind}: no YAML outside the appendix`);
            assert.match(appendix, /```yaml/);
        }
        const none = proposalQuestion('tom_uam@1.2.0', TEXT, FACTS, { ...context, reasons: { since: 'abc1234', revisions: [], questions: [], commits: [] } });
        assert.match(none.document!, /No revision entry, answered question or commit was found for this section since the extract's commit `abc1234`/);
        const same = proposalQuestion('tom_uam@1.2.0', TEXT, FACTS, { ...context, differences: [] });
        assert.match(same.document!, /The versions differ in review marks only/);
        const deleted: DependencyProposal = { ...TODO, kind: 'todoDeleted', ours: 'core/dep9', theirs: null, options: ['refile', 'markRefused'] };
        const onTodos: Array<[DependencyProposal['kind'], DependencyProposal]> = [['memberAdded', TODO], ['todoDeleted', deleted]];
        for (const [kind, p] of onTodos) {
            const q = proposalQuestion('tom_uam@1.2.0', p, FACTS, { provider: { todo: 'core/dep9', status: kind === 'todoDeleted' ? undefined : 'not-started', flows: [], completed: false, ...(kind === 'todoDeleted' ? { missing: 'it was deleted' } : {}) } });
            assert.equal(q.document, undefined, `${kind}: no document`);
            assert.match(q.text, /^\*\*In short\.\*\* tom_uam@1\.2\.0 DEP-3 \(The audit export endpoint\), provider PRV-PROV-1: [^\n]*Decide [^\n]*Recommended: \*\*/, `${kind}: the short version`);
            assert.match(q.text, kind === 'todoDeleted' ? /`core\/dep9` could not be read: it was deleted/ : /- \*\*Status:\*\* not-started/, `${kind}: the provider`);
            for (const o of q.options) { assert.ok(q.text.includes(`**${o.label}**`) && /\. It does not /.test(q.text), `${kind}: ${o.id} explained`); }
        }
        // The port's context reaches the question that is asked.
        const { p, calls } = ports();
        await resolveProposals('tom_uam@1.2.0', [TEXT], { ...p, context: () => context });
        assert.match(calls.asked[0].q.document ?? '', /The export answers within 5 s\./);
    });
});
