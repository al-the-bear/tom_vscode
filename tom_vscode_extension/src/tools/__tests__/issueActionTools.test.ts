/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (item_types) */
/**
 * The issue tools (collab_execution 11_cex2; tools/issue-action-tools.ts) over the issue buttons' memory world
 * (services/__tests__/_issueWorld.ts), and the issue item's refusal of the generic flow tool.
 *
 *   IAT-1 tomAi_acceptIssue: the issue, its candidate and the link; the product needed when the repository holds
 *         several; the input checked
 *   IAT-2 tomAi_issueClosingSteps: the steps per delivered change item; a release without a delivery record refused
 *   IAT-3 tomAi_issueConfirmation: confirmed closes; silent refused before the due date; the input checked
 *   IAT-5 tomAi_reviseIssueCandidate: revised through the tool; a taken candidate refused; the input checked
 *   IAT-4 tomAi_setFlowStatus refuses an issue item and the flow `issue` (issuekit moves it); the process item of an
 *         issue-evaluation process (category issue-acceptance, input issue) is not refused
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub({ workspaceFolders: [] });

import { acceptIssueImpl, issueClosingStepsImpl, issueConfirmationImpl, reviseIssueCandidateImpl } from '../issue-action-tools';
import { issueRow, issueWorld } from '../../services/__tests__/_issueWorld';
import { setFlowStatus, type TodoFlowPorts } from '../../services/todoFlowService';
import { processItemRefusal } from '../../utils/processItem';
import type { ProcessDefinition } from '../../utils/processDefinition';
import { withTiming } from './_timing.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

describe('the issue tools (11_cex2)', () => {
    test('IAT-1: tomAi_acceptIssue', async () => {
        const w = issueWorld();
        delete w.ports.ask; // an agent's call: no picker
        const out = JSON.parse(await withTiming('tomAi_acceptIssue:typical', () => acceptIssueImpl(w.ports, { quest: 'uam', report: 'o/uam#17', category: 'F', rootCause: 'F1' })));
        assert.deepEqual([out.ok, out.issue, out.product, out.duplicate], [true, 'UAM-alqaab', 'tom_uam', false]);
        assert.match(out.candidate, /^uam\/req_alon-/);
        assert.equal(issueRow(w, 'UAM-alqaab').candidate, out.candidate);
        const needed = JSON.parse(await acceptIssueImpl(w.ports, { quest: 'uam', report: 'o/both#3' }));
        assert.deepEqual([needed.ok, needed.code], [false, 'productNeeded']);
        assert.equal(JSON.parse(await acceptIssueImpl(w.ports, { quest: 'uam', report: '' })).ok, false);
    });

    test('IAT-2: tomAi_issueClosingSteps', async () => {
        const w = issueWorld();
        const a = JSON.parse(await acceptIssueImpl(w.ports, { quest: 'uam', report: 'o/uam#17' }));
        Object.assign(issueRow(w, a.issue), { changeItems: ['tom_uam@1.0.1#CI-1'], status: 'testing' });
        const none = JSON.parse(await acceptIssueImpl(w.ports, { quest: 'uam', report: 'o/uam#18' }));
        assert.ok(none.ok);
        const refused = JSON.parse(await issueClosingStepsImpl(w.ports, { quest: 'uam', release: 'tom_uam@1.0.1' }));
        assert.deepEqual([refused.ok, refused.code], [false, 'noDeliveryRecord']);
        w.delivered['tom_uam@1.0.1'] = ['CHI-ITEM-1'];
        w.confirms.push(true);
        const out = JSON.parse(await withTiming('tomAi_issueClosingSteps:typical', () => issueClosingStepsImpl(w.ports, { quest: 'uam', release: 'tom_uam@1.0.1' })));
        assert.equal(out.ok, true);
        assert.deepEqual(out.steps.map((s: Json) => [s.issue, s.outcome]), [[a.issue, 'awaitingConfirmation']]);
        assert.equal(JSON.parse(await issueClosingStepsImpl(w.ports, { quest: 'uam', release: '' })).ok, false);
    });

    test('IAT-3: tomAi_issueConfirmation', async () => {
        const w = issueWorld();
        const a = JSON.parse(await acceptIssueImpl(w.ports, { quest: 'uam', report: 'o/uam#17' }));
        Object.assign(issueRow(w, a.issue), { changeItems: ['tom_uam@1.0.1#CI-1'], status: 'testing' });
        w.delivered['tom_uam@1.0.1'] = ['CHI-ITEM-1'];
        w.confirms.push(true);
        await issueClosingStepsImpl(w.ports, { quest: 'uam', release: 'tom_uam@1.0.1' });
        const early = JSON.parse(await issueConfirmationImpl(w.ports, { quest: 'uam', issue: a.issue, answer: 'silent' }));
        assert.deepEqual([early.ok, early.code], [false, 'notDue']);
        const out = JSON.parse(await withTiming('tomAi_issueConfirmation:typical', () => issueConfirmationImpl(w.ports, { quest: 'uam', issue: a.issue, answer: 'confirmed' })));
        assert.deepEqual(out, { ok: true, issue: a.issue, answer: 'confirmed' });
        assert.equal(issueRow(w, a.issue).status, 'closed');
        assert.equal(JSON.parse(await issueConfirmationImpl(w.ports, { quest: 'uam', issue: a.issue, answer: 'maybe' as never })).ok, false);
    });

    test('IAT-4: the generic flow tool refuses issue items; an issue-evaluation process item is not refused', () => {
        const written: string[] = [];
        const ports: TodoFlowPorts = {
            readTodo: (quest, id) => ({ todo: { quest, id, status: 'in-progress', processes: [{ process: 'issue', status: 'new' }], ...(id.startsWith('UAM-') ? { item_types: ['issue'] } : {}) } }),
            facetOf: () => ({ id: 'issue', statuses: [{ id: 'new', label: 'New', end: false }, { id: 'analyzed', label: 'Analyzed', end: false }], start: 'new', transitions: [{ from: 'new', to: 'analyzed', by: ['agent', 'user'] }], endMapping: {}, historyLimit: 10 }),
            kindOf: () => 'flow',
            writeTodo: (_q, id) => { written.push(id); },
            now: () => '2026-12-17T10:00:00+01:00',
        };
        const item = setFlowStatus(ports, { quest: 'uam', todo: 'UAM-alqaab', flow: 'negotiation', status: 'analyzed' }, 'agent');
        assert.deepEqual([item.ok, item.code], [false, 'issueItem']);
        assert.match(String(item.error), /moves only through issuekit/);
        const flow = setFlowStatus(ports, { quest: 'uam', todo: 'own1', flow: 'issue', status: 'analyzed' }, 'user');
        assert.deepEqual([flow.ok, flow.code], [false, 'issueItem']);
        assert.deepEqual(written, [], 'nothing written');
        const def = { id: 'issue_evaluation', name: 'Issue evaluation', categories: ['issue-acceptance'], input: { kind: 'issue' } } as unknown as ProcessDefinition;
        assert.equal(processItemRefusal({ run: 'planning', process: { id: 'issue_evaluation', todo: 'isseval_x', input: { kind: 'issue', issue: 'o/r#1' } }, def, todo: { id: 'isseval_x', status: 'not-started' } }), undefined);
        assert.match(String(processItemRefusal({ run: 'default', process: { id: 'issue_evaluation', todo: 'isseval_x' }, def, todo: { id: 'isseval_x', status: 'not-started' } })), /runs no process/);
    });

    test('IAT-5: tomAi_reviseIssueCandidate', async () => {
        const w = issueWorld();
        delete w.ports.ask;
        const a = JSON.parse(await acceptIssueImpl(w.ports, { quest: 'uam', report: 'o/uam#17' }));
        const out = JSON.parse(await withTiming('tomAi_reviseIssueCandidate:typical', () => reviseIssueCandidateImpl(w.ports, { quest: 'uam', issue: a.issue, category: 'F', rootCause: 'F4' })));
        assert.deepEqual([out.ok, out.action, out.candidate], [true, 'revised', a.candidate]);
        issueRow(w, a.issue).changeItems = ['tom_uam@1.0.1#CI-2'];
        const taken = JSON.parse(await reviseIssueCandidateImpl(w.ports, { quest: 'uam', issue: a.issue, withdraw: true }));
        assert.deepEqual([taken.ok, taken.code], [false, 'taken']);
        assert.equal(JSON.parse(await reviseIssueCandidateImpl(w.ports, { quest: 'uam', issue: '' })).ok, false);
    });
});
