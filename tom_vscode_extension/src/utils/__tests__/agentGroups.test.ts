/**
 * The agent groups' rules (collab_execution 07_cex1, utils/agentGroups.ts). Pure.
 *
 *   AGRP-1 the home group: the variable, a release run and a run working for the release, a partner's run, default;
 *          names read back
 *   AGRP-2 a release group with two partner child groups: who collaborates, who may send to whom
 *   AGRP-3 a run supervising two groups: its role, the group of a call (ambiguous without a name), sends in each
 *   AGRP-4 the quest's default group under its quest-master, another quest's default apart; no supervisor refuses
 *   AGRP-5 nesting: a cycle refused with its path, a three-level chain accepted; claiming a supervised group refused;
 *          release; a release's groups removed; the file read back
 *   AGRP-6 the worked release (relgroups1): a release lane's own release; else the release of the todo the run's item
 *          works on — this quest's (the release group) or, through a pointer, the owner's (the partner group); none;
 *          the releases whose groups ended: every release of the quest whose release todo is no longer active, with why
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    agentRoleOf, checkSend, claimSupervision, collaboratorsOf, defaultGroupRecord, emptyAgentGroups, findGroup, groupKindOf,
    endedReleaseGroups, groupOfCall, groupsSupervisedBy, homeGroupOf, workedRelease, parseAgentGroups, parseRunText, releaseGroupRecords, releaseSupervision,
    runText, setGroupParent, withGroups, withoutReleaseGroups, type AgentGroupsFile, type AgentMember, type AgentSupervisor,
} from '../agentGroups';

const sup = (quest: string, run: string, role?: string): AgentSupervisor => ({ quest, run, window: 'w-1', session: 'default', since: '2026-12-11T10:00:00Z', ...(role ? { role } : {}) });
const REL = 'tom_uam@1.2.0';
const release = (): AgentGroupsFile => withGroups(emptyAgentGroups(), releaseGroupRecords({
    release: REL, quest: 'uam', releaseMaster: sup('uam', 'rel-tom_uam-1_2_0', 'release_master'),
    partners: [{ quest: 'core', supervisor: sup('core', 'quest-master') }, { quest: 'sqm', supervisor: sup('sqm', 'quest-master') }],
}));
const member = (quest: string, run: string, group: string): AgentMember => ({ quest, run, group });

describe('agent groups', () => {
    test('AGRP-1: the home group', () => {
        assert.equal(homeGroupOf({ quest: 'uam', variable: ' team-a ' }), 'team-a', 'the variable first');
        assert.equal(homeGroupOf({ quest: 'uam', release: { release: REL, quest: 'uam' } }), REL, 'a run of the release\'s quest');
        assert.equal(homeGroupOf({ quest: 'core', release: { release: REL, quest: 'uam' } }), `${REL}/core`, 'a partner\'s run: its child group');
        assert.equal(homeGroupOf({ quest: 'uam', variable: '' }), 'default');
        assert.deepEqual([groupKindOf('default'), groupKindOf(REL), groupKindOf(`${REL}/core`), groupKindOf('team-a')],
            [{ kind: 'default' }, { kind: 'release', release: REL }, { kind: 'partner', release: REL, partnerQuest: 'core' }, { kind: 'other' }]);
        assert.deepEqual(parseRunText('uam/rel-x'), { quest: 'uam', run: 'rel-x' });
        assert.equal(parseRunText('uam'), undefined);
    });

    test('AGRP-2: a release group with two partner child groups', () => {
        const f = release();
        const members = [
            member('uam', 'rel-tom_uam-1_2_0', REL), member('uam', 'docs', REL),
            member('core', 'pointer-1', `${REL}/core`), member('sqm', 'pointer-2', `${REL}/sqm`), member('sqm', 'other', 'default'),
        ];
        const top = findGroup(f, 'core', REL)!;
        assert.equal(top.quest, 'uam', 'a release group is found from any quest');
        assert.deepEqual(collaboratorsOf(f, members, top).map(runText), ['uam/docs', 'core/quest-master', 'sqm/quest-master'], 'its runs and the child groups\' supervisors; the release master is none');
        assert.deepEqual(collaboratorsOf(f, members, findGroup(f, 'sqm', `${REL}/sqm`)!).map(runText), ['sqm/pointer-2']);

        const ask = checkSend(f, members, { quest: 'core', run: 'pointer-1' }, 'supervisor', `${REL}/core`);
        assert.ok(ask.ok && runText(ask.to) === 'core/quest-master' && !ask.asSupervisor, 'a partner member asks its child group\'s supervisor');
        const up = checkSend(f, members, { quest: 'core', run: 'quest-master' }, 'supervisor', REL);
        assert.ok(up.ok && runText(up.to) === 'uam/rel-tom_uam-1_2_0', 'the child supervisor asks the release master');
        const down = checkSend(f, members, { quest: 'uam', run: 'rel-tom_uam-1_2_0' }, { quest: 'sqm', run: 'quest-master' }, REL);
        assert.ok(down.ok && down.asSupervisor, 'the release master tells a child supervisor');
        const sideways = checkSend(f, members, { quest: 'core', run: 'pointer-1' }, { quest: 'sqm', run: 'pointer-2' }, `${REL}/core`);
        assert.equal(!sideways.ok && sideways.code, 'onlyToSupervisor');
        const skip = checkSend(f, members, { quest: 'core', run: 'pointer-1' }, 'supervisor', REL);
        assert.equal(!skip.ok && skip.code, 'notInGroup', 'a member of a child group does not talk into the parent');
        const notMine = checkSend(f, members, { quest: 'uam', run: 'rel-tom_uam-1_2_0' }, { quest: 'sqm', run: 'pointer-2' }, REL);
        assert.equal(!notMine.ok && notMine.code, 'notACollaborator', 'the release master reaches a child\'s members through its supervisor');
    });

    test('AGRP-3: a run supervising two groups', () => {
        let f = release();
        const qm = sup('core', 'quest-master', 'quest_master');
        const r = claimSupervision(f, 'core', 'default', qm);
        assert.ok(r.ok);
        f = r.file;
        assert.deepEqual(groupsSupervisedBy(f, qm).map((g) => g.name), [`${REL}/core`, 'default']);
        assert.equal(agentRoleOf(f, qm), 'supervisor');
        assert.equal(agentRoleOf(f, { quest: 'core', run: 'pointer-1' }), 'collaborator');
        const caller = member('core', 'quest-master', 'default');
        const ambiguous = groupOfCall(f, caller);
        assert.ok(!ambiguous.ok && ambiguous.code === 'ambiguousGroup');
        assert.deepEqual(!ambiguous.ok && ambiguous.code === 'ambiguousGroup' ? ambiguous.groups : [], ['default', `${REL}/core`], 'refused with its groups');
        assert.deepEqual(groupOfCall(f, caller, REL), { ok: true, group: REL });
        assert.deepEqual(groupOfCall(f, member('core', 'pointer-1', `${REL}/core`)), { ok: true, group: `${REL}/core` }, 'a collaborator: its home group');
        const members = [member('core', 'pointer-1', `${REL}/core`), member('core', 'work', 'default')];
        assert.ok(checkSend(f, members, qm, { quest: 'core', run: 'work' }, 'default').ok, 'in its default group');
        assert.ok(checkSend(f, members, qm, { quest: 'core', run: 'pointer-1' }, `${REL}/core`).ok, 'in its release child group');
        assert.equal((checkSend(f, members, qm, { quest: 'core', run: 'work' }, `${REL}/core`) as { code?: string }).code, 'notACollaborator', 'each group\'s collaborators apart');
    });

    test('AGRP-4: the quest\'s default group', () => {
        const f = withGroups(emptyAgentGroups(), [defaultGroupRecord('uam', sup('uam', 'quest-master', 'quest_master')), defaultGroupRecord('core')]);
        const members = [member('uam', 'a', 'default'), member('core', 'b', 'default')];
        assert.deepEqual(collaboratorsOf(f, members, findGroup(f, 'uam', 'default')!).map(runText), ['uam/a'], 'another quest\'s default apart');
        assert.ok(checkSend(f, members, { quest: 'uam', run: 'a' }, 'supervisor', 'default').ok);
        const none = checkSend(f, members, { quest: 'core', run: 'b' }, 'supervisor', 'default');
        assert.equal(!none.ok && none.code, 'noSupervisor');
        assert.equal((checkSend(f, members, { quest: 'core', run: 'b' }, 'supervisor', 'nowhere') as { code?: string }).code, 'unknownGroup');
    });

    test('AGRP-5: nesting, claiming, releasing, the file', () => {
        let f = withGroups(emptyAgentGroups(), [{ quest: 'q', name: 'a' }, { quest: 'q', name: 'b' }, { quest: 'q', name: 'c' }]);
        for (const [child, parent] of [['b', 'a'], ['c', 'b']]) { const r = setGroupParent(f, 'q', child, parent); assert.ok(r.ok); f = r.file; }
        const cycle = setGroupParent(f, 'q', 'a', 'c');
        assert.ok(!cycle.ok && cycle.code === 'cycle');
        assert.deepEqual(!cycle.ok && cycle.code === 'cycle' ? cycle.path : [], ['a', 'c', 'b', 'a']);
        assert.equal((setGroupParent(f, 'q', 'a', 'a') as { code?: string }).code, 'cycle', 'its own parent');
        assert.equal((setGroupParent(f, 'q', 'a', 'zz') as { code?: string }).code, 'unknownGroup');
        const cleared = setGroupParent(f, 'q', 'c', undefined);
        assert.ok(cleared.ok && findGroup(cleared.file, 'q', 'c')!.parent === undefined);

        const r1 = claimSupervision(f, 'q', 'a', sup('q', 'one'));
        assert.ok(r1.ok);
        const taken = claimSupervision(r1.file, 'q', 'a', sup('q', 'two'));
        assert.ok(!taken.ok && taken.code === 'supervised' && taken.supervisor === 'q/one');
        const released = releaseSupervision(r1.file, 'q', 'a', { quest: 'q', run: 'one' });
        assert.equal(findGroup(released, 'q', 'a')!.supervisor, undefined);
        const fresh = claimSupervision(emptyAgentGroups(), 'q', 'new', sup('q', 'two'), 'missing');
        assert.equal(!fresh.ok && fresh.code, 'unknownGroup', 'a parent that does not exist');

        const gone = withoutReleaseGroups(withGroups(release(), [defaultGroupRecord('uam')]), REL);
        assert.deepEqual(gone.groups.map((g) => g.name), ['default'], 'a release\'s groups removed, the rest kept');
        const back = parseAgentGroups(JSON.stringify(release()));
        assert.deepEqual(back, release());
        assert.deepEqual(parseAgentGroups('not json'), emptyAgentGroups());
        assert.deepEqual(parseAgentGroups(JSON.stringify({ groups: [{ name: 'x' }, { quest: 'q', name: 'y', supervisor: { quest: 'q' } }] })).groups, [{ quest: 'q', name: 'y' }], 'unreadable records left out');
    });

    test('AGRP-6: the worked release and the releases that ended', () => {
        const releases: Record<string, { release: string; quest: string }> = {
            m1: { release: 'tom_uam@1.2.0', quest: 'uam' },
            wv1: { release: 'tom_uam@1.2.0', quest: 'uam' },
        };
        const releaseOfTodo = (todo: string) => releases[todo];
        // A release lane: its own release, whatever it works on.
        assert.deepEqual(workedRelease({ quest: 'uam', laneRelease: 'tom_uam@1.3.0', currentTodo: 'm1', releaseOfTodo }), { release: 'tom_uam@1.3.0', quest: 'uam' });
        // A run of the owning quest working a member: the release group.
        const own = workedRelease({ quest: 'uam', currentTodo: 'm1', releaseOfTodo });
        assert.equal(homeGroupOf({ quest: 'uam', ...(own ? { release: own } : {}) }), 'tom_uam@1.2.0');
        // A partner's run working the pointer wv1 (its record uam's): the partner group.
        const partner = workedRelease({ quest: 'webwork', currentTodo: 'wv1', releaseOfTodo });
        assert.equal(homeGroupOf({ quest: 'webwork', ...(partner ? { release: partner } : {}) }), 'tom_uam@1.2.0/webwork');
        // Nothing sending, or a todo of no release: default; the variable wins over all.
        assert.equal(workedRelease({ quest: 'webwork', releaseOfTodo }), undefined);
        assert.equal(workedRelease({ quest: 'webwork', currentTodo: 'own7', releaseOfTodo }), undefined);
        assert.equal(homeGroupOf({ quest: 'webwork', variable: 'team-a', ...(partner ? { release: partner } : {}) }), 'team-a');

        let f: AgentGroupsFile = withGroups(emptyAgentGroups(), [
            ...releaseGroupRecords({ release: 'tom_uam@1.2.0', quest: 'uam', releaseMaster: sup('uam', 'rel-tom_uam-1_2_0'), partners: [{ quest: 'webwork' }] }),
            ...releaseGroupRecords({ release: 'tom_uam@1.3.0', quest: 'uam', releaseMaster: sup('uam', 'rel-tom_uam-1_3_0'), partners: [] }),
            ...releaseGroupRecords({ release: 'tom_sqm@2.0.0', quest: 'sqm', releaseMaster: sup('sqm', 'rel-tom_sqm-2_0_0'), partners: [] }),
            defaultGroupRecord('uam', sup('uam', 'quest-master')),
        ]);
        const state = (release: string) => (release === 'tom_uam@1.2.0' ? 'completed' : release === 'tom_uam@1.3.0' ? 'active' : 'withdrawn');
        assert.deepEqual(endedReleaseGroups(f, 'uam', state), [{ release: 'tom_uam@1.2.0', why: 'completed' }], 'only this quest\'s releases; an active one stays');
        assert.deepEqual(endedReleaseGroups(f, 'sqm', state), [{ release: 'tom_sqm@2.0.0', why: 'withdrawn' }]);
        f = withoutReleaseGroups(f, 'tom_uam@1.2.0');
        assert.deepEqual(endedReleaseGroups(f, 'uam', state), [], 'taken down: nothing left to end');
    });
});
