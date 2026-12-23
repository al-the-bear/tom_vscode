/**
 * The agent collaboration tools (collab_execution 07_cex3, tools/agent-collab-tools.ts) over a real exchange store in
 * a scratch folder and fake ports: the caller, the members, the confirmations, the open asks.
 *
 *   ACT-1 tomAi_claimSupervisorRole: confirmed and entered; declined; refused while another run supervises; a parent
 *         that makes a cycle refused; no reason
 *   ACT-2 tomAi_getCollaborators: the supervisor and the collaborators with their cards; a run outside the group;
 *         a run working in two groups must name one
 *   ACT-3 tomAi_sendToAgent: a collaborator to its supervisor, waiting for the answer; a tell; the refusals of the role
 *         rules (another collaborator, a group without a supervisor, a run outside it)
 *   ACT-4 tomAi_answerAgent and tomAi_closeExchange with their refusals; tomAi_getInbox of a supervisor across its groups
 *   ACT-5 tomAi_answerForUser: answered through the ask; refused for approvals, an ask of a queued process before its
 *         hand-over, an ask of a run outside the groups, a caller that supervises nothing, an unknown ask
 *   ACT-7 an ask the deputy setting handed to a deputy (07_cex4): that run answers it whatever its groups, the answer
 *         marked "answered for the user by …"; another run is still refused; the user first: askGone
 *   ACT-6 losing a supervisor, per group: released, its window gone — the group's open exchanges end with "no
 *         supervisor any more", its other group keeps its supervisor; tomAi_releaseSupervisorRole's refusals
 *   ACT-8 a release's groups (relgroups1): the release start's group supervised by the release lane (release_master),
 *         a partner group under it supervised by the partner's quest-master — a collaborator of the release group, so
 *         the release master and the partner talk without any claim; a partner's run in the partner group talks to its
 *         supervisor; taking down one partner's group (its placement ended) and then the release's (its end): their open
 *         exchanges end with the reason, the records go, other releases' groups stay
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    answerAgentImpl, answerForUserImpl, claimSupervisorRoleImpl, closeExchangeImpl, getCollaboratorsImpl, getInboxImpl, loseSupervisor,
    NO_SUPERVISOR_REASON, PLACEMENT_ENDED_REASON, RELEASE_ENDED_REASON, releaseSupervisorRoleImpl, sendToAgentImpl, setUpPartnerGroup,
    setUpReleaseGroup, takeDownReleaseGroups, type AgentCollabDeps,
} from '../agent-collab-tools';
import { AgentExchangeStore } from '../../services/agentExchanges';
import { findGroup, groupsWithGoneSupervisor, type AgentMember, type AgentRunRef } from '../../utils/agentGroups';
import type { SupervisedAsk } from '../../utils/agentAsks';
import { withTiming } from './_timing.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-agent-collab-'));
after(() => { fs.rmSync(SANDBOX, { recursive: true, force: true }); });

let n = 0;
interface World {
    deps: AgentCollabDeps;
    store: AgentExchangeStore;
    me: AgentRunRef | undefined;
    members: AgentMember[];
    confirmAnswer: boolean;
    confirmed: string[];
    asks: SupervisedAsk[];
    answered: Array<{ id: string; response: Record<string, unknown> }>;
    events: string[];
    answerOnSend?: (id: string) => void;
}

function world(): World {
    const store = new AgentExchangeStore(path.join(SANDBOX, `w${++n}`), { now: () => new Date(2026, 11, 11, 12, 0, 0) });
    const w: World = { store, me: undefined, members: [], confirmAnswer: true, confirmed: [], asks: [], answered: [], events: [], deps: undefined as unknown as AgentCollabDeps };
    w.deps = {
        caller: () => w.me,
        windowId: () => 'w-1',
        session: (r) => `default@${r.run}`,
        groups: () => store.groups(),
        updateGroups: (change) => store.updateGroups(change),
        members: () => w.members,
        card: (r) => ({ state: 'idle', run: `${r.quest}/${r.run}` }),
        store,
        send: async (draft) => {
            const exchange = store.open(draft);
            store.delivered(exchange.id, 'queued');
            w.answerOnSend?.(exchange.id);
            return { exchange: store.exchange(exchange.id)!, delivered: 'queued' };
        },
        waitForExchange: async (id) => store.exchange(id),
        confirm: async (q) => { w.confirmed.push(q); return w.confirmAnswer; },
        asks: () => w.asks,
        answerAsk: (ask, response) => { w.answered.push({ id: ask.id, response }); return true; },
        event: (kind, title) => { w.events.push(`${kind}: ${title}`); },
        now: () => new Date(2026, 11, 11, 12, 0, 0),
    };
    return w;
}
const as = (w: World, quest: string, run: string): void => { w.me = { quest, run }; };
const call = async (p: Promise<string>): Promise<Json> => JSON.parse(await p);
const QM = { quest: 'uam', run: 'quest-master' };

/** uam's default group supervised by quest-master, with docs and tests in it. */
async function staffed(): Promise<World> {
    const w = world();
    w.members = [{ ...QM, group: 'default' }, { quest: 'uam', run: 'docs', group: 'default' }, { quest: 'uam', run: 'tests', group: 'default' }];
    as(w, 'uam', 'quest-master');
    const r = await call(withTiming('tomAi_claimSupervisorRole:typical', () => claimSupervisorRoleImpl(w.deps, { reason: 'the quest master of uam' })));
    assert.equal(r.ok, true, JSON.stringify(r));
    return w;
}

describe('the agent collaboration tools', () => {
    test('ACT-1: claiming the supervisor role', async () => {
        const w = await staffed();
        assert.match(w.confirmed[0], /uam\/quest-master asks to supervise the agent group default: the quest master of uam/);
        assert.equal(findGroup(w.store.groups(), 'uam', 'default')?.supervisor?.run, 'quest-master');
        assert.ok(w.events.some((e) => e.startsWith('role: uam/quest-master supervises default')));
        as(w, 'uam', 'docs');
        const taken = await call(claimSupervisorRoleImpl(w.deps, { reason: 'me too' }));
        assert.deepEqual([taken.code, taken.supervisor], ['supervised', 'uam/quest-master']);
        assert.equal((await call(claimSupervisorRoleImpl(w.deps, { reason: '' }))).code, 'noReason');
        w.confirmAnswer = false;
        assert.equal((await call(claimSupervisorRoleImpl(w.deps, { group: 'team-a', reason: 'a team' }))).code, 'declined');
        assert.equal(findGroup(w.store.groups(), 'uam', 'team-a'), undefined, 'declined: nothing written');
        w.confirmAnswer = true;
        assert.equal((await call(claimSupervisorRoleImpl(w.deps, { group: 'team-a', parentGroup: 'default', reason: 'a team' }))).ok, true);
        as(w, 'uam', 'quest-master');
        const cycle = await call(claimSupervisorRoleImpl(w.deps, { group: 'default', parentGroup: 'team-a', reason: 'loop' }));
        assert.equal(cycle.code, 'cycle');
        assert.equal((await call(claimSupervisorRoleImpl({ ...w.deps, caller: () => undefined }, { reason: 'x' }))).code, 'noCaller');
    });

    test('ACT-2: the collaborators', async () => {
        const w = await staffed();
        as(w, 'uam', 'docs');
        const r = await call(withTiming('tomAi_getCollaborators:typical', () => getCollaboratorsImpl(w.deps, {})));
        assert.deepEqual([r.group, r.supervisor.run, r.collaborators.map((c: Json) => c.run), r.you], ['default', 'uam/quest-master', ['uam/docs', 'uam/tests'], 'collaborator']);
        assert.equal(r.supervisor.card.state, 'idle', 'with the run cards');
        w.members.push({ quest: 'uam', run: 'stranger', group: 'other' });
        as(w, 'uam', 'stranger');
        assert.equal((await call(getCollaboratorsImpl(w.deps, { group: 'default' }))).code, 'notInGroup');
        assert.equal((await call(getCollaboratorsImpl(w.deps, {}))).code, 'unknownGroup');
        as(w, 'uam', 'docs');
        await call(claimSupervisorRoleImpl(w.deps, { group: 'team-a', reason: 'a team' }));
        const ambiguous = await call(getCollaboratorsImpl(w.deps, {}));
        assert.deepEqual([ambiguous.code, ambiguous.groups], ['ambiguousGroup', ['default', 'team-a']], 'a run working in two groups names one');
    });

    test('ACT-3: sending', async () => {
        const w = await staffed();
        as(w, 'uam', 'docs');
        w.answerOnSend = (id) => { w.store.answer(id, QM, '1.2.0', { v: '1.2.0' }); };
        const asked = await call(sendToAgentImpl(w.deps, { to: 'supervisor', kind: 'ask', text: 'Which version?' }));
        assert.deepEqual([asked.ok, asked.answer, asked.data, asked.from], [true, '1.2.0', { v: '1.2.0' }, 'uam/quest-master'], 'waited for the answer');
        w.answerOnSend = undefined;
        const told = await call(withTiming('tomAi_sendToAgent:typical', () => sendToAgentImpl(w.deps, { to: 'supervisor', kind: 'tell', text: 'done' })));
        assert.deepEqual([told.ok, told.delivered, told.to], [true, 'queued', 'uam/quest-master'], 'a tell does not wait');
        const noWait = await call(sendToAgentImpl(w.deps, { to: 'supervisor', kind: 'ask', text: 'later?', waitForAnswer: false }));
        assert.ok(noWait.exchangeId && !noWait.answer);
        const ended = await call(sendToAgentImpl({ ...w.deps, waitForExchange: async (id) => { w.store.close(id, 'run gone'); return w.store.exchange(id); } }, { to: 'supervisor', kind: 'wait', text: 'blocked' }));
        assert.deepEqual([ended.code, ended.error.includes('run gone')], ['exchangeEnded', true]);
        assert.equal((await call(sendToAgentImpl(w.deps, { to: 'uam/tests', kind: 'tell', text: 'hi' }))).code, 'onlyToSupervisor', 'a collaborator only to its supervisor');
        as(w, 'uam', 'quest-master');
        assert.equal((await call(sendToAgentImpl(w.deps, { to: 'uam/tests', kind: 'tell', text: 'go' }))).ok, true, 'the supervisor to a collaborator');
        assert.equal((await call(sendToAgentImpl(w.deps, { to: 'core/x', kind: 'tell', text: 'go' }))).code, 'notACollaborator');
        assert.equal((await call(sendToAgentImpl(w.deps, { to: 'nowhere', kind: 'tell', text: 'go' }))).code, 'invalidAddressee');
        assert.equal((await call(sendToAgentImpl(w.deps, { to: 'supervisor', kind: 'shout' as never, text: 'go' }))).code, 'invalidKind');
        assert.equal((await call(sendToAgentImpl(w.deps, { to: 'supervisor', kind: 'tell', text: ' ' }))).code, 'noText');
        loseSupervisor(w.deps, findGroup(w.store.groups(), 'uam', 'default')!, 'released');
        as(w, 'uam', 'docs');
        assert.equal((await call(sendToAgentImpl(w.deps, { to: 'supervisor', kind: 'tell', text: 'hello?' }))).code, 'noSupervisor');
        assert.ok(w.events.some((e) => e.startsWith('exchange: uam/docs asks uam/quest-master')));
    });

    test('ACT-4: answering, closing, the inbox', async () => {
        const w = await staffed();
        as(w, 'uam', 'docs');
        const a = await call(sendToAgentImpl(w.deps, { to: 'supervisor', kind: 'ask', text: 'Which version?', waitForAnswer: false }));
        const b = await call(sendToAgentImpl(w.deps, { to: 'supervisor', kind: 'ask', text: 'And the date?', waitForAnswer: false }));
        assert.equal((await call(answerAgentImpl(w.deps, { exchangeId: a.exchangeId, text: 'me?' }))).code, 'notTheAddressee');
        as(w, 'uam', 'quest-master');
        await call(claimSupervisorRoleImpl(w.deps, { group: 'team-b', reason: 'a second group' }));
        const inbox = await call(withTiming('tomAi_getInbox:typical', () => getInboxImpl(w.deps, { mode: 'details' })));
        assert.deepEqual(inbox.supervises, ['default', 'team-b'], 'across its groups');
        assert.deepEqual(inbox.exchanges.map((x: Json) => [x.id, x.direction, x.with, x.text]), [[a.exchangeId, 'to you', 'uam/docs', 'Which version?'], [b.exchangeId, 'to you', 'uam/docs', 'And the date?']]);
        const answered = await call(withTiming('tomAi_answerAgent:typical', () => answerAgentImpl(w.deps, { exchangeId: a.exchangeId, text: '1.2.0' })));
        assert.deepEqual([answered.ok, answered.state, answered.to], [true, 'answered', 'uam/docs']);
        const twice = await call(answerAgentImpl(w.deps, { exchangeId: a.exchangeId, text: 'again' }));
        assert.deepEqual([twice.code, twice.state], ['notOpen', 'answered'], 'answering twice: refused with the state');
        assert.equal((await call(answerAgentImpl(w.deps, { exchangeId: 'x-0', text: 'x' }))).code, 'unknownExchange');
        assert.equal((await call(closeExchangeImpl(w.deps, { exchangeId: b.exchangeId, reason: '' }))).code, 'noReason');
        assert.equal((await call(withTiming('tomAi_closeExchange:typical', () => closeExchangeImpl(w.deps, { exchangeId: b.exchangeId, reason: 'answered in the meeting' })))).state, 'closed');
        as(w, 'uam', 'tests');
        assert.equal((await call(closeExchangeImpl(w.deps, { exchangeId: a.exchangeId, reason: 'x' }))).code, 'notYours');
        as(w, 'uam', 'quest-master');
        assert.deepEqual((await call(getInboxImpl(w.deps, {}))).exchanges, [], 'nothing open any more');
    });

    test('ACT-5: answering for the user', async () => {
        const w = await staffed();
        w.members.push({ quest: 'core', run: 'other', group: 'default' });
        w.asks = [
            { id: 'q1', kind: 'question', run: 'docs', quest: 'uam', title: 'Which one?', data: {} },
            { id: 'p1', kind: 'picker', run: 'tests', quest: 'uam', title: 'Pick', data: { items: [{ label: 'a' }, { label: 'b' }] } },
            { id: 'ap', kind: 'approval', run: 'docs', quest: 'uam', title: 'Run rm?', data: {} },
            { id: 'qp', kind: 'question', run: 'docs', quest: 'uam', title: 'In a process', data: {}, queuedProcess: true },
            { id: 'xq', kind: 'question', run: 'other', quest: 'core', title: 'Elsewhere', data: {} },
        ];
        const inbox = await call(getInboxImpl(w.deps, {}));
        assert.deepEqual(inbox.asks.map((a: Json) => [a.id, a.userOnly ?? false]), [['q1', false], ['p1', false], ['ap', true], ['qp', true]], 'its collaborators\' asks, the user\'s own marked');
        const ok = await call(withTiming('tomAi_answerForUser:typical', () => answerForUserImpl(w.deps, { askId: 'q1', answer: 'the second' })));
        assert.deepEqual([ok.ok, ok.answered, w.answered[0]], [true, 'the second', { id: 'q1', response: { type: 'submit', text: 'the second' } }]);
        assert.deepEqual((await call(answerForUserImpl(w.deps, { askId: 'p1', answer: 'b' }))).answered, 'b');
        assert.deepEqual(w.answered[1].response, { selected: [1] });
        assert.equal((await call(answerForUserImpl(w.deps, { askId: 'ap', answer: 'yes' }))).code, 'userOnly');
        assert.equal((await call(answerForUserImpl(w.deps, { askId: 'qp', answer: 'yes' }))).code, 'queuedProcess', 'an ask of a queued process before its hand-over');
        assert.equal((await call(answerForUserImpl(w.deps, { askId: 'xq', answer: 'yes' }))).code, 'notYourGroup');
        assert.equal((await call(answerForUserImpl(w.deps, { askId: 'nope', answer: 'yes' }))).code, 'unknownAsk');
        as(w, 'uam', 'docs');
        assert.equal((await call(answerForUserImpl(w.deps, { askId: 'q1', answer: 'yes' }))).code, 'notASupervisor');
        assert.equal(w.answered.length, 2, 'nothing answered by a refusal');
    });

    test('ACT-6: losing a supervisor, per group', async () => {
        const w = await staffed();
        await call(claimSupervisorRoleImpl(w.deps, { group: 'team-b', reason: 'a second group' }));
        w.members.push({ quest: 'uam', run: 'b1', group: 'team-b' });
        as(w, 'uam', 'docs');
        const inDefault = await call(sendToAgentImpl(w.deps, { to: 'supervisor', kind: 'ask', text: 'q?', waitForAnswer: false }));
        as(w, 'uam', 'b1');
        const inTeam = await call(sendToAgentImpl(w.deps, { to: 'supervisor', kind: 'ask', text: 'q?', waitForAnswer: false }));
        as(w, 'uam', 'quest-master');
        const ambiguous = await call(releaseSupervisorRoleImpl(w.deps, {}));
        assert.equal(ambiguous.code, 'ambiguousGroup', 'supervising two groups: name one');
        const released = await call(withTiming('tomAi_releaseSupervisorRole:typical', () => releaseSupervisorRoleImpl(w.deps, { group: 'team-b' })));
        assert.deepEqual([released.ok, released.ended], [true, [inTeam.exchangeId]], 'only that group\'s open exchanges end');
        assert.equal(w.store.exchange(inTeam.exchangeId)?.closed?.reason, NO_SUPERVISOR_REASON);
        assert.equal(w.store.exchange(inDefault.exchangeId)?.state, 'open', 'the other group keeps its supervisor and its exchanges');
        assert.equal(findGroup(w.store.groups(), 'uam', 'default')?.supervisor?.run, 'quest-master');
        assert.equal(findGroup(w.store.groups(), 'uam', 'team-b')?.supervisor, undefined);
        assert.equal((await call(releaseSupervisorRoleImpl(w.deps, { group: 'team-b' }))).code, 'notASupervisor');
        // Its window gone for 90 seconds: the check finds the group and it loses its supervisor too.
        const gone = groupsWithGoneSupervisor(w.store.groups(), () => false);
        assert.deepEqual(gone.map((g) => g.name), ['default']);
        assert.deepEqual(loseSupervisor(w.deps, gone[0], 'its window is gone'), [inDefault.exchangeId]);
        assert.equal(w.store.exchange(inDefault.exchangeId)?.closed?.reason, NO_SUPERVISOR_REASON);
        assert.ok(w.events.some((e) => e.includes('no longer supervises default: its window is gone')));
    });

    test('ACT-7: answering an ask handed to the deputy', async () => {
        const w = world();
        w.members = [{ quest: 'uam', run: 'quest-keeper', group: 'default' }, { quest: 'uam', run: 'r1', group: 'default' }];
        w.asks = [{ id: 'q1', kind: 'question', run: 'r1', quest: 'uam', title: 'Which one?', data: {}, queuedProcess: true, handedTo: { quest: 'uam', run: 'quest-keeper', deputy: 'questKeeper' } }];
        as(w, 'uam', 'quest-keeper');
        const ok = await call(answerForUserImpl(w.deps, { askId: 'q1', answer: 'the second' }));
        assert.deepEqual([ok.ok, ok.as, ok.mark], [true, 'questKeeper', 'answered for the user by the quest keeper']);
        assert.deepEqual(w.answered[0].response, { type: 'submit', text: '(answered for the user by the quest keeper) the second' }, 'the asking turn knows whom it heard');
        as(w, 'uam', 'r1');
        assert.equal((await call(answerForUserImpl(w.deps, { askId: 'q1', answer: 'x' }))).code, 'notASupervisor', 'another run is still refused');
        as(w, 'uam', 'quest-keeper');
        w.deps = { ...w.deps, answerAsk: () => false };
        assert.equal((await call(answerForUserImpl(w.deps, { askId: 'q1', answer: 'x' }))).code, 'askGone', 'you answered first');
    });

    test('ACT-8: a release\'s groups, set up and taken down', async () => {
        const w = world();
        const REL = 'tom_uam@1.2.0';
        const LANE = 'rel-tom_uam-1_2_0';
        setUpReleaseGroup(w.deps, { release: REL, quest: 'uam', lane: LANE, window: 'w-1', session: `default@${LANE}`, since: '2026-12-23T10:00:00Z' });
        setUpPartnerGroup(w.deps, { release: REL, owner: 'uam', partner: 'webwork', supervisor: { quest: 'webwork', run: 'quest-master', window: '', session: 'default@quest-master', since: '2026-12-23T10:00:00Z' } });
        setUpReleaseGroup(w.deps, { release: 'tom_uam@1.3.0', quest: 'uam', lane: 'rel-tom_uam-1_3_0', window: 'w-1', session: 'default@rel-tom_uam-1_3_0', since: '2026-12-23T10:00:00Z' });
        const release = findGroup(w.store.groups(), 'uam', REL)!;
        assert.deepEqual([release.supervisor?.run, release.supervisor?.role, release.parent], [LANE, 'release_master', undefined]);
        const partner = findGroup(w.store.groups(), 'webwork', `${REL}/webwork`)!;
        assert.deepEqual([partner.quest, partner.parent, partner.supervisor?.run], ['uam', REL, 'quest-master'], 'found from the partner quest too: release groups are named across quests');
        assert.equal(w.confirmed.length, 0, 'no claim, no confirmation per group');
        assert.ok(w.events.some((e) => e === `role: uam/${LANE} supervises ${REL} (release_master): set up at the release start`));
        // The partner's quest master is a collaborator of the release group: it asks the release master; a partner run asks it.
        w.members = [{ quest: 'uam', run: LANE, group: REL }, { quest: 'webwork', run: 'quest-master', group: 'default' }, { quest: 'webwork', run: 'views', group: `${REL}/webwork` }];
        as(w, 'webwork', 'quest-master');
        const up = await call(sendToAgentImpl(w.deps, { to: 'supervisor', kind: 'tell', text: 'the views are queued', group: REL }));
        assert.equal(up.ok, true, JSON.stringify(up));
        as(w, 'webwork', 'views');
        const ask = await call(sendToAgentImpl(w.deps, { to: 'supervisor', kind: 'ask', text: 'which theme?', waitForAnswer: false }));
        assert.equal(ask.ok, true, JSON.stringify(ask));
        // The partner's placement ended: its group goes, its open exchange ends; the release group stays.
        const one = takeDownReleaseGroups(w.deps, REL, PLACEMENT_ENDED_REASON, 'webwork');
        assert.deepEqual(one.removed, [`${REL}/webwork`]);
        assert.equal(w.store.exchange(ask.exchangeId)?.state, 'closed');
        assert.equal(w.store.exchange(ask.exchangeId)?.closed?.reason, PLACEMENT_ENDED_REASON);
        assert.ok(findGroup(w.store.groups(), 'uam', REL), 'the release group stays');
        // The release ended: its groups go, the other release's stay.
        setUpPartnerGroup(w.deps, { release: REL, owner: 'uam', partner: 'webwork', supervisor: { quest: 'webwork', run: 'quest-master', window: '', session: 'default@quest-master', since: 'x' } });
        as(w, 'uam', LANE);
        const toPartner = await call(sendToAgentImpl(w.deps, { to: 'webwork/quest-master', kind: 'ask', text: 'status?', group: REL, waitForAnswer: false }));
        const all = takeDownReleaseGroups(w.deps, REL, RELEASE_ENDED_REASON);
        assert.deepEqual(all.removed, [REL, `${REL}/webwork`]);
        assert.equal(toPartner.ok, true, JSON.stringify(toPartner));
        assert.ok(all.ended.includes(toPartner.exchangeId));
        assert.equal(w.store.exchange(toPartner.exchangeId)?.closed?.reason, RELEASE_ENDED_REASON);
        assert.equal(findGroup(w.store.groups(), 'uam', REL), undefined);
        assert.ok(findGroup(w.store.groups(), 'uam', 'tom_uam@1.3.0'), 'another release\'s group stays');
        assert.deepEqual(takeDownReleaseGroups(w.deps, REL, RELEASE_ENDED_REASON), { removed: [], ended: [] }, 'nothing left: nothing done');
    });
});
