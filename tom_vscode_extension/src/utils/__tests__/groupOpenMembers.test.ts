/**
 * A group never finishes while members are open (groupopen1; src/utils/groupOpenMembers.ts), pure.
 *
 *   GOM-1 allMembersDone: completed and cancelled end a member; an empty group is not done
 *   GOM-2 openWalkMembers: each open member with its reason, in order — needs attention (sent by the item), unchecked
 *         by hand, skipped by hand, user action, decision-needed / failed, blocked (with what blocks it), reference
 *         missing, run elsewhere, not reached; done members left out; the texts of the hold and of the accepted note
 *   GOM-3 userActionGate: an open user-action member before the target that a later open member waits for (by
 *         dependencies or blocked_by, bare or `<quest>/<id>`) holds; done, not waited for, or after the target: none
 *   GOM-4 groupCompletionWarning names the open members; none open: undefined
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { allMembersDone, groupCompletionWarning, groupOpenAcceptedNote, groupOpenHoldText, memberDone, openWalkMembers, userActionGate } from '../groupOpenMembers.js';

describe('a group never finishes while members are open', () => {
    test('GOM-1: allMembersDone', () => {
        assert.equal(memberDone('Completed'), true);
        assert.equal(memberDone('cancelled'), true);
        assert.equal(memberDone('in-progress'), false);
        assert.equal(allMembersDone(['completed', 'cancelled']), true);
        assert.equal(allMembersDone(['completed', 'group']), false);
        assert.equal(allMembersDone([]), false);
    });

    test('GOM-2: openWalkMembers and the texts', () => {
        const open = openWalkMembers([
            { id: 'a', status: 'completed' },
            { id: 'b', status: 'in-progress' },
            { id: 'c', status: 'not-started' },
            { id: 'd', status: 'not-started' },
            { id: 'e', status: 'not-started', userAction: true },
            { id: 'f', status: 'decision-needed' },
            { id: 'g', status: 'blocked', blockedReason: 'waits for x' },
            { id: 'h', missing: true },
            { id: 'q2/i', status: 'not-started', elsewhere: true },
            { id: 'j', status: 'not-started' },
            { id: 'k', status: 'cancelled', elsewhere: true },
        ], { sent: new Set(['b']), unchecked: ['c'], skipped: ['d'] });
        assert.deepEqual(open.map((m) => `${m.id}:${m.reason}${m.detail ? `:${m.detail}` : ''}`), [
            'b:needs attention', 'c:unchecked by hand', 'd:skipped by hand', 'e:user action', 'f:decision-needed', 'g:blocked:waits for x',
            'h:reference missing', 'q2/i:run elsewhere', 'j:not reached',
        ]);
        assert.equal(groupOpenHoldText('g1', open.slice(5, 7)), 'g1 has open members: g (blocked: waits for x), h (reference missing)');
        assert.equal(groupOpenAcceptedNote('2026-12-31', 'it1', open.slice(3, 4)), '2026-12-31: the walk it1 was accepted with open members (the group stays open): e (user action).');
    });

    test('GOM-3: userActionGate', () => {
        const members = [
            { id: 'a', status: 'completed' },
            { id: 'u', status: 'not-started', userAction: true },
            { id: 'b', status: 'not-started' },
            { id: 'c', status: 'not-started', waitsFor: ['q1/u'] },
            { id: 'd', status: 'not-started', waitsFor: ['u'] },
        ];
        assert.deepEqual(userActionGate(members, 'b'), { id: 'u', dependents: ['c', 'd'] }, 'u is before the target and c, d wait for it');
        assert.equal(userActionGate(members, 'a'), undefined, 'u is after the target');
        assert.equal(userActionGate(members.map((m) => (m.id === 'u' ? { ...m, status: 'completed' } : m)), 'b'), undefined, 'done');
        assert.equal(userActionGate(members.map((m) => ({ ...m, waitsFor: [] })), 'b'), undefined, 'nobody waits for it');
        assert.equal(userActionGate(members.map((m) => (m.id === 'c' || m.id === 'd' ? { ...m, status: 'cancelled' } : m)), 'b'), undefined, 'those waiting are done');
    });

    test('GOM-4: groupCompletionWarning', () => {
        assert.match(groupCompletionWarning('g', [{ id: 'a', status: 'blocked' }, { id: 'b' }])!, /^g was set completed while 2 members are not done: a \(blocked\), b \(not found\)\./);
        assert.match(groupCompletionWarning('g', [{ id: 'a', status: 'blocked' }])!, /while a member is not done/);
        assert.equal(groupCompletionWarning('g', []), undefined);
    });
});
