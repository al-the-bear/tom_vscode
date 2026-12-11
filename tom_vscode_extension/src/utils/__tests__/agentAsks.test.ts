/**
 * Answering for the user and the run's agent role (collab_execution 07_cex3, utils/agentAsks.ts, utils/agentGroups.ts).
 * Pure.
 *
 *   AASK-1 the refusals: approvals and plans are the user's only; an ask of a queued process before its hand-over
 *          (DP-402); an ask of a run outside the supervisor's groups
 *   AASK-2 the response per kind: a question's text, a picker's item or own entry, an MD Browser button by id or label
 *   AASK-3 the agent_role choice per role: collaborator, supervisor, supervisor-with-parent, none
 *   AASK-4 a supervisor's window gone: its groups found
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { answerForUserRefusal, answerResponseFor, type SupervisedAsk } from '../agentAsks';
import { agentRoleChoice, defaultGroupRecord, emptyAgentGroups, groupsWithGoneSupervisor, releaseGroupRecords, withGroups, type AgentSupervisor } from '../agentGroups';

const ask = (o: Partial<SupervisedAsk> = {}): SupervisedAsk => ({ id: 'a1', kind: 'question', run: 'docs', quest: 'uam', title: 'Which one?', data: {}, ...o });
const sup = (quest: string, run: string, window = 'w-1'): AgentSupervisor => ({ quest, run, window, session: 'default', since: 't' });

describe('answering for the user', () => {
    test('AASK-1: the refusals', () => {
        assert.equal(answerForUserRefusal(ask(), true), undefined, 'a question of a collaborator, outside a queued process');
        assert.equal(answerForUserRefusal(ask({ kind: 'picker' }), true), undefined);
        assert.equal(answerForUserRefusal(ask({ kind: 'mdBrowser' }), true), undefined);
        assert.equal(answerForUserRefusal(ask({ kind: 'approval' }), true)?.code, 'userOnly', 'a tool approval');
        assert.equal(answerForUserRefusal(ask({ kind: 'plan' }), true)?.code, 'userOnly', 'a plan proposal');
        const queued = answerForUserRefusal(ask({ queuedProcess: true }), true);
        assert.equal(queued?.code, 'queuedProcess', 'an ask of a queued process before the deputy hand-over');
        assert.match(queued!.error, /deputy setting/);
        assert.equal(answerForUserRefusal(ask(), false)?.code, 'notYourGroup');
    });

    test('AASK-2: the response per kind', () => {
        assert.deepEqual(answerResponseFor(ask(), 'the second', 'b'), { ok: true, response: { type: 'submit', text: 'b — the second' }, summary: 'b — the second' });
        const picker = ask({ kind: 'picker', data: { items: [{ label: 'one' }, { label: 'two' }] } });
        assert.deepEqual(answerResponseFor(picker, 'two').ok && (answerResponseFor(picker, 'two') as { response: unknown }).response, { selected: [1] });
        assert.deepEqual((answerResponseFor(picker, 'three') as { response: unknown }).response, { other: 'three' }, 'not an item: the user\'s own entry');
        const md = ask({ kind: 'mdBrowser', data: { buttons: [{ id: 'ok', label: 'Accept' }, { id: 'no', label: 'Reject' }] } });
        assert.deepEqual((answerResponseFor(md, '', 'Accept') as { response: unknown }).response, { type: 'mdButton', buttonId: 'ok' }, 'by label');
        assert.deepEqual((answerResponseFor(md, 'no') as { response: unknown }).response, { type: 'mdButton', buttonId: 'no' }, 'by id');
        assert.equal((answerResponseFor(md, 'maybe') as { code?: string }).code, 'noSuchChoice');
        assert.equal((answerResponseFor(ask({ kind: 'approval' }), 'yes') as { code?: string }).code, 'unknownKind');
    });

    test('AASK-3: the agent_role choice per role', () => {
        const REL = 'tom_uam@1.2.0';
        const file = withGroups(emptyAgentGroups(), [
            ...releaseGroupRecords({ release: REL, quest: 'uam', releaseMaster: sup('uam', 'rel-tom_uam-1_2_0'), partners: [{ quest: 'core', supervisor: sup('core', 'quest-master') }] }),
            defaultGroupRecord('uam', sup('uam', 'quest-master')),
            defaultGroupRecord('sqm'),
        ]);
        assert.equal(agentRoleChoice(file, { quest: 'uam', run: 'docs', group: 'default' }), 'collaborator', 'its home group has a supervisor');
        assert.equal(agentRoleChoice(file, { quest: 'uam', run: 'quest-master', group: 'default' }), 'supervisor');
        assert.equal(agentRoleChoice(file, { quest: 'uam', run: 'rel-tom_uam-1_2_0', group: REL }), 'supervisor', 'the release master');
        assert.equal(agentRoleChoice(file, { quest: 'core', run: 'quest-master', group: 'default' }), 'supervisor-with-parent', 'a partner\'s child group under the release group');
        assert.equal(agentRoleChoice(file, { quest: 'sqm', run: 'x', group: 'default' }), undefined, 'a group without a supervisor: the aspect is not sent');
        assert.equal(agentRoleChoice(file, { quest: 'web', run: 'x', group: 'default' }), undefined, 'no group at all');
    });

    test('AASK-4: a supervisor\'s window gone', () => {
        const file = withGroups(emptyAgentGroups(), [defaultGroupRecord('uam', sup('uam', 'qm', 'w-gone')), defaultGroupRecord('core', sup('core', 'qm', 'w-live')), defaultGroupRecord('sqm')]);
        assert.deepEqual(groupsWithGoneSupervisor(file, (w) => w === 'w-live').map((g) => g.quest), ['uam']);
    });
});
