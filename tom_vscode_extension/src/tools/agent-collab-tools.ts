/**
 * The agent collaboration tools (collab_execution 07_cex3; the rules: utils/agentGroups.ts and utils/agentAsks.ts,
 * the store: services/agentExchanges.ts, the delivery: services/agentMessageDelivery.ts). Runs on one machine talk in
 * groups through each group's supervisor; every tool takes `group`, by default the caller's home group (a run that
 * works in several groups must name it).
 *
 *   tomAi_getCollaborators      — the group's supervisor and collaborators with their run cards
 *   tomAi_sendToAgent           — ask, tell or wait: to the supervisor, or as supervisor to a collaborator; `urgent`
 *   tomAi_answerAgent           — answer an exchange addressed to the caller
 *   tomAi_closeExchange         — end an open exchange the caller sent or received
 *   tomAi_getInbox              — the caller's open exchanges (a supervisor's across its groups) and the asks it may answer
 *   tomAi_answerForUser         — a supervisor answers a collaborator's question, picker or MD Browser ask
 *   tomAi_claimSupervisorRole   — become a group's supervisor (the user confirms)
 *   tomAi_releaseSupervisorRole — end the role in a group
 *
 * Losing a supervisor (released, revoked, its window gone 90 seconds) ends the group's open exchanges with "no
 * supervisor any more" ({@link loseSupervisor}). There is no master control across quests.
 */

import type { SharedToolDefinition } from './shared-tool-registry';
import type { Exchange, ExchangeKind, ExchangeRefusal } from '../services/agentExchanges';
import type { DeliveryHow } from '../utils/agentMessages';
import { answerForUserRefusal, answerResponseFor, type SupervisedAsk } from '../utils/agentAsks';
import { answeredMark } from '../utils/deputySetting';
import {
    checkSend, claimSupervision, collaboratorsOf, findGroup, groupKindOf, groupOfCall, groupsSupervisedBy, isCollaborator, parseRunText,
    partnerGroupName, releaseGroupName, releaseGroupRecords, releaseSupervision, runText, sameRun, setGroupParent, withGroups, withoutReleaseGroups,
    type AgentGroup, type AgentGroupsFile, type AgentMember, type AgentRuleRefusal, type AgentRunRef, type AgentSupervisor,
} from '../utils/agentGroups';

/** The open-exchange reason a lost supervisor leaves. */
export const NO_SUPERVISOR_REASON = 'no supervisor any more';

/** What the collaboration tools work with. */
export interface AgentCollabDeps {
    /** The calling turn's run (this window's quest), or undefined outside one. */
    caller(): AgentRunRef | undefined;
    windowId(): string;
    /** The session the caller's turn runs in. */
    session(run: AgentRunRef): string;
    groups(): AgentGroupsFile;
    updateGroups<R extends { ok: false }>(change: (file: AgentGroupsFile) => { ok: true; file: AgentGroupsFile } | R): { ok: true; file: AgentGroupsFile } | R;
    /** Every run known on this machine with its home group (this window's live, the others' from their run cards). */
    members(): AgentMember[];
    /** A run's card (its state, process position, current todo, leases), when known. */
    card(run: AgentRunRef): Record<string, unknown> | undefined;
    store: {
        exchange(id: string): Exchange | undefined;
        exchanges(): Exchange[];
        answer(id: string, by: AgentRunRef, text: string, data?: unknown): { ok: true; exchange: Exchange } | ExchangeRefusal;
        close(id: string, reason: string): { ok: true; exchange: Exchange } | ExchangeRefusal;
    };
    send(draft: { kind: ExchangeKind; from: AgentRunRef; to: AgentRunRef; group: string; groupQuest: string; text: string; data?: unknown; urgent?: boolean }): Promise<{ exchange: Exchange; delivered: DeliveryHow | 'pending' }>;
    /** Wait until exchange `id` is answered or closed (no timeout; ends when the turn is cancelled). */
    waitForExchange(id: string): Promise<Exchange | undefined>;
    /** Ask the user to confirm (no timeout). */
    confirm(question: string): Promise<boolean>;
    /** Every open ask on this machine (questions, pickers, MD Browser asks, approvals, plans). */
    asks(): SupervisedAsk[];
    /** Answer `ask` with the panel's `response`; false when it is gone. */
    answerAsk(ask: SupervisedAsk, response: Record<string, unknown>): boolean;
    /** A group, role or exchange event in the notification log. */
    event(kind: 'group' | 'role' | 'exchange', title: string, details?: string[]): void;
    now(): Date;
}

const answer = (value: unknown): string => JSON.stringify(value, null, 2);
const refuse = (code: string, error: string, extra: Record<string, unknown> = {}): string => answer({ ok: false, code, error, ...extra });
const NO_CALLER = 'The collaboration tools work for the run the calling turn works in: none here.';

function callerMember(deps: AgentCollabDeps): AgentMember | undefined {
    const c = deps.caller();
    if (!c) { return undefined; }
    return deps.members().find((m) => sameRun(m, c)) ?? { ...c, group: 'default' };
}

/** The group a call works in, found, or the refusal as the tool answers it. */
function groupFor(deps: AgentCollabDeps, me: AgentMember, named: string | undefined): { group: AgentGroup; file: AgentGroupsFile } | string {
    const file = deps.groups();
    const which = groupOfCall(file, me, named);
    if (!which.ok) { return refusalText(which); }
    const group = findGroup(file, me.quest, which.group);
    if (!group) { return refuse('unknownGroup', `There is no group "${which.group}" for ${runText(me)} (no supervisor ever claimed it).`); }
    return { group, file };
}

function refusalText(r: AgentRuleRefusal): string {
    const { ok: _ok, code, error, ...rest } = r;
    return refuse(code, error, rest);
}

/**
 * The group loses its supervisor (released, revoked, the window gone): the record keeps no supervisor, its open
 * exchanges end with "no supervisor any more". Answers the exchanges ended.
 */
export function loseSupervisor(deps: Pick<AgentCollabDeps, 'updateGroups' | 'store' | 'event'>, group: AgentGroup, why: string): string[] {
    if (!group.supervisor) { return []; }
    const sup = group.supervisor;
    deps.updateGroups((file) => ({ ok: true, file: releaseSupervision(file, group.quest, group.name, sup) }));
    const ended: string[] = [];
    for (const x of deps.store.exchanges()) {
        if (x.state === 'closed' || x.group !== group.name || (x.groupQuest !== group.quest && !group.name.includes('@'))) { continue; }
        if (x.state === 'open' && deps.store.close(x.id, NO_SUPERVISOR_REASON).ok) { ended.push(x.id); }
    }
    deps.event('role', `${runText(sup)} no longer supervises ${group.name}: ${why}`, ended.length ? [`Ended: ${ended.join(', ')}`] : undefined);
    return ended;
}

// ---------------------------------------------------------------------------
// A release's groups: set up at its start and each partner placement, taken down at its end or withdrawal
// ---------------------------------------------------------------------------

/** The reasons a release's groups end their open exchanges with. */
export const RELEASE_ENDED_REASON = 'release ended';
export const RELEASE_WITHDRAWN_REASON = 'release withdrawn';
export const PLACEMENT_ENDED_REASON = 'partner placement ended';

type GroupWriteDeps = Pick<AgentCollabDeps, 'updateGroups' | 'event'>;

/**
 * The release start (services/releaseStart.ts): the release group `<product>@<version>` of `quest`, supervised by the
 * release lane in the role `release_master`. Confirmed with the start itself (the user's own start, or the ask an
 * agent's start answers), never asked per group. A partner group already there keeps its parent.
 */
export function setUpReleaseGroup(deps: GroupWriteDeps, o: { release: string; quest: string; lane: string; window: string; session: string; since: string }): AgentGroup {
    const releaseMaster: AgentSupervisor = { quest: o.quest, run: o.lane, window: o.window, session: o.session, since: o.since, role: 'release_master' };
    const [record] = releaseGroupRecords({ release: o.release, quest: o.quest, releaseMaster, partners: [] });
    deps.updateGroups((file) => ({ ok: true, file: withGroups(file, [record]) }));
    deps.event('role', `${o.quest}/${o.lane} supervises ${record.name} (release_master): set up at the release start`);
    return record;
}

/**
 * A partner placement (services/partnerMembers.ts): the child group `<product>@<version>/<partner>` of the owning
 * quest, its parent the release group, supervised by `supervisor` (the partner quest's `quest-master` run, which queues
 * the pointer).
 */
export function setUpPartnerGroup(deps: GroupWriteDeps, o: { release: string; owner: string; partner: string; supervisor: AgentSupervisor }): AgentGroup {
    const record: AgentGroup = { quest: o.owner, name: partnerGroupName(o.release, o.partner), parent: releaseGroupName(o.release), supervisor: o.supervisor };
    deps.updateGroups((file) => ({ ok: true, file: withGroups(file, [record]) }));
    deps.event('role', `${runText(o.supervisor)} supervises ${record.name} (partner of ${o.release}): set up at the placement`);
    return record;
}

/**
 * Take a release's groups down (its end or withdrawal; `partner`: only that partner's group, its placement ended):
 * their open exchanges end with `reason`, the records go. Answers the groups removed and the exchanges ended.
 */
export function takeDownReleaseGroups(deps: Pick<AgentCollabDeps, 'groups' | 'updateGroups' | 'store' | 'event'>, release: string, reason: string, partner?: string): { removed: string[]; ended: string[] } {
    const names = new Set(deps.groups().groups
        .filter((g) => { const k = groupKindOf(g.name); return partner ? k.kind === 'partner' && k.release === release && k.partnerQuest === partner : (k.kind === 'release' || k.kind === 'partner') && k.release === release; })
        .map((g) => g.name));
    if (!names.size) { return { removed: [], ended: [] }; }
    const ended: string[] = [];
    for (const x of deps.store.exchanges()) {
        if (x.state === 'open' && names.has(x.group) && deps.store.close(x.id, reason).ok) { ended.push(x.id); }
    }
    deps.updateGroups((file) => ({ ok: true, file: partner ? { ...file, groups: file.groups.filter((g) => !names.has(g.name)) } : withoutReleaseGroups(file, release) }));
    deps.event('role', `${[...names].join(', ')} taken down: ${reason}`, ended.length ? [`Ended: ${ended.join(', ')}`] : undefined);
    return { removed: [...names].sort(), ended };
}

// ---------------------------------------------------------------------------
// tomAi_getCollaborators
// ---------------------------------------------------------------------------

export async function getCollaboratorsImpl(deps: AgentCollabDeps, input: { group?: string }): Promise<string> {
    const me = callerMember(deps);
    if (!me) { return refuse('noCaller', NO_CALLER); }
    const g = groupFor(deps, me, input?.group);
    if (typeof g === 'string') { return g; }
    const { group, file } = g;
    const members = deps.members();
    const inGroup = sameRun(group.supervisor, me) || isCollaborator(file, members, group, me);
    if (!inGroup) { return refuse('notInGroup', `${runText(me)} is neither in ${group.name} nor its supervisor.`); }
    const card = (r: AgentRunRef) => ({ run: runText(r), ...(deps.card(r) ? { card: deps.card(r) } : {}) });
    return answer({
        ok: true, group: group.name, quest: group.quest, ...(group.parent ? { parent: group.parent } : {}),
        supervisor: group.supervisor ? { ...card(group.supervisor), since: group.supervisor.since, ...(group.supervisor.role ? { role: group.supervisor.role } : {}) } : null,
        collaborators: collaboratorsOf(file, members, group).map(card),
        you: sameRun(group.supervisor, me) ? 'supervisor' : 'collaborator',
    });
}

// ---------------------------------------------------------------------------
// tomAi_sendToAgent
// ---------------------------------------------------------------------------

export interface SendToAgentInput {
    to: string;
    kind: ExchangeKind;
    text: string;
    data?: unknown;
    waitForAnswer?: boolean;
    urgent?: boolean;
    group?: string;
}

export async function sendToAgentImpl(deps: AgentCollabDeps, input: SendToAgentInput): Promise<string> {
    const me = callerMember(deps);
    if (!me) { return refuse('noCaller', NO_CALLER); }
    if (!['ask', 'tell', 'wait'].includes(input?.kind)) { return refuse('invalidKind', '`kind` is ask, tell or wait.'); }
    const text = String(input?.text ?? '').trim();
    if (!text) { return refuse('noText', '`text` says what the message is.'); }
    const to = input.to === 'supervisor' ? 'supervisor' : parseRunText(String(input.to ?? ''));
    if (!to) { return refuse('invalidAddressee', '`to` is `supervisor` or `<quest>/<run>`.'); }
    const g = groupFor(deps, me, input.group);
    if (typeof g === 'string') { return g; }
    const check = checkSend(g.file, deps.members(), me, to, g.group.name);
    if (!check.ok) { return refusalText(check); }
    const sent = await deps.send({ kind: input.kind, from: me, to: check.to, group: g.group.name, groupQuest: g.group.quest, text, ...(input.data !== undefined ? { data: input.data } : {}), ...(input.urgent ? { urgent: true } : {}) });
    deps.event('exchange', `${runText(me)} ${input.kind === 'tell' ? 'tells' : input.kind === 'wait' ? 'waits for' : 'asks'} ${runText(check.to)} (${sent.exchange.id}, ${sent.delivered})${input.urgent ? ' — urgent' : ''}`, [text.split('\n')[0].slice(0, 200)]);
    const wait = input.waitForAnswer ?? input.kind !== 'tell';
    if (!wait || input.kind === 'tell') {
        return answer({ ok: true, exchangeId: sent.exchange.id, delivered: sent.delivered, to: runText(check.to), group: g.group.name });
    }
    const done = await deps.waitForExchange(sent.exchange.id);
    if (!done) { return answer({ ok: true, exchangeId: sent.exchange.id, delivered: sent.delivered, waited: 'cancelled', note: 'The turn was cancelled; the exchange stays open and its answer comes as a message.' }); }
    if (done.state === 'answered' && done.answer) {
        return answer({ ok: true, exchangeId: done.id, answer: done.answer.text, ...(done.answer.data !== undefined ? { data: done.answer.data } : {}), from: runText(done.answer.by) });
    }
    return answer({ ok: false, code: 'exchangeEnded', exchangeId: done.id, error: `${done.id} ended without an answer: ${done.closed?.reason ?? done.state}.` });
}

// ---------------------------------------------------------------------------
// tomAi_answerAgent, tomAi_closeExchange
// ---------------------------------------------------------------------------

export async function answerAgentImpl(deps: AgentCollabDeps, input: { exchangeId: string; text: string; data?: unknown }): Promise<string> {
    const me = deps.caller();
    if (!me) { return refuse('noCaller', NO_CALLER); }
    const text = String(input?.text ?? '').trim();
    if (!text) { return refuse('noText', '`text` is the answer.'); }
    const r = deps.store.answer(String(input?.exchangeId ?? ''), me, text, input.data);
    if (!r.ok) { return refuse(r.code, r.error, r.state ? { state: r.state } : {}); }
    deps.event('exchange', `${runText(me)} answers ${runText(r.exchange.from)} (${r.exchange.id})`, [text.split('\n')[0].slice(0, 200)]);
    return answer({ ok: true, exchangeId: r.exchange.id, state: r.exchange.state, to: runText(r.exchange.from) });
}

export async function closeExchangeImpl(deps: AgentCollabDeps, input: { exchangeId: string; reason: string }): Promise<string> {
    const me = deps.caller();
    if (!me) { return refuse('noCaller', NO_CALLER); }
    const x = deps.store.exchange(String(input?.exchangeId ?? ''));
    if (!x) { return refuse('unknownExchange', `There is no exchange ${String(input?.exchangeId ?? '')}.`); }
    if (!sameRun(x.from, me) && !sameRun(x.to, me)) { return refuse('notYours', `${x.id} is between ${runText(x.from)} and ${runText(x.to)}.`); }
    const reason = String(input?.reason ?? '').trim();
    if (!reason) { return refuse('noReason', '`reason` says why it ends.'); }
    const r = deps.store.close(x.id, reason);
    if (!r.ok) { return refuse(r.code, r.error, r.state ? { state: r.state } : {}); }
    deps.event('exchange', `${runText(me)} closes ${x.id}: ${reason}`);
    return answer({ ok: true, exchangeId: x.id, state: r.exchange.state });
}

// ---------------------------------------------------------------------------
// tomAi_getInbox
// ---------------------------------------------------------------------------

export async function getInboxImpl(deps: AgentCollabDeps, input: { mode?: 'summary' | 'details'; group?: string }): Promise<string> {
    const me = callerMember(deps);
    if (!me) { return refuse('noCaller', NO_CALLER); }
    const file = deps.groups();
    const supervised = groupsSupervisedBy(file, me).filter((g) => !input?.group || g.name === input.group);
    const details = input?.mode === 'details';
    const open = deps.store.exchanges().filter((x) => x.state === 'open' && (sameRun(x.to, me) || sameRun(x.from, me)) && (!input?.group || x.group === input.group));
    const members = deps.members();
    const asks = supervised.length ? deps.asks().filter((a) => supervised.some((g) => isCollaborator(file, members, g, { quest: a.quest, run: a.run }))) : [];
    return answer({
        ok: true, run: runText(me), group: me.group, supervises: supervised.map((g) => g.name),
        exchanges: open.map((x) => ({
            id: x.id, kind: x.kind, group: x.group, direction: sameRun(x.to, me) ? 'to you' : 'from you',
            with: runText(sameRun(x.to, me) ? x.from : x.to), at: x.createdAt, ...(x.delivered ? { delivered: x.delivered.how } : {}),
            ...(details ? { text: x.text, ...(x.data !== undefined ? { data: x.data } : {}) } : { text: x.text.split('\n')[0].slice(0, 120) }),
        })),
        ...(supervised.length ? {
            asks: asks.map((a) => {
                const refused = answerForUserRefusal(a, true);
                return { id: a.id, kind: a.kind, run: `${a.quest}/${a.run}`, title: a.title, ...(refused ? { userOnly: true, why: refused.code } : {}) };
            }),
        } : {}),
    });
}

// ---------------------------------------------------------------------------
// tomAi_answerForUser
// ---------------------------------------------------------------------------

export async function answerForUserImpl(deps: AgentCollabDeps, input: { askId: string; answer: string; choice?: string }): Promise<string> {
    const me = callerMember(deps);
    if (!me) { return refuse('noCaller', NO_CALLER); }
    const ask = deps.asks().find((a) => a.id === String(input?.askId ?? ''));
    // An ask the deputy setting handed to this run (07_cex4): it answers as the user's deputy, whatever its groups.
    const handed = ask?.handedTo && sameRun(ask.handedTo, me) ? ask.handedTo : undefined;
    const file = deps.groups();
    const supervised = groupsSupervisedBy(file, me);
    if (!handed && !supervised.length) { return refuse('notASupervisor', `${runText(me)} supervises no group: only a supervisor, or the deputy an ask was handed to, answers for the user.`); }
    if (!ask) { return refuse('unknownAsk', `No open ask ${String(input?.askId ?? '')} (tomAi_getInbox lists those you may answer).`); }
    const members = deps.members();
    const mine = !!handed || supervised.some((g) => isCollaborator(file, members, g, { quest: ask.quest, run: ask.run }));
    const refused = answerForUserRefusal(handed ? { ...ask, queuedProcess: false } : ask, mine);
    if (refused) { return refuse(refused.code, refused.error); }
    const response = answerResponseFor(ask, handed && ask.kind === 'question' ? `(${answeredMark(handed.deputy)}) ${String(input?.answer ?? '')}` : String(input?.answer ?? ''), input?.choice);
    if (!response.ok) { return refuse(response.code, response.error); }
    if (!deps.answerAsk(ask, response.response)) { return refuse('askGone', `${ask.title}: the ask was settled meanwhile (the user answered first).`); }
    deps.event('exchange', `${runText(me)} answered for the user${handed ? ` as ${handed.deputy}` : ''}: ${ask.title} (${ask.quest}/${ask.run})`, [response.summary]);
    return answer({ ok: true, askId: ask.id, run: `${ask.quest}/${ask.run}`, answered: response.summary, ...(handed ? { as: handed.deputy, mark: answeredMark(handed.deputy) } : {}) });
}

// ---------------------------------------------------------------------------
// tomAi_claimSupervisorRole, tomAi_releaseSupervisorRole
// ---------------------------------------------------------------------------

/** Make `run` the supervisor of `group` (created when missing) after the user confirmed; shared with the run-creating tool. */
export async function claimSupervisorFor(deps: AgentCollabDeps, run: AgentRunRef, group: string, opts: { parent?: string; reason: string; role?: string }): Promise<string> {
    const file = deps.groups();
    const existing = findGroup(file, run.quest, group);
    if (existing?.supervisor && !sameRun(existing.supervisor, run)) {
        return refuse('supervised', `${group} is supervised by ${runText(existing.supervisor)}.`, { supervisor: runText(existing.supervisor) });
    }
    if (opts.parent) {
        const probe = setGroupParent(existing ? file : { ...file, groups: [...file.groups, { quest: run.quest, name: group }] }, run.quest, group, opts.parent);
        if (!probe.ok) { return refusalText(probe); }
    }
    const ok = await deps.confirm(`${runText(run)} asks to supervise the agent group ${group}${opts.parent ? ` (parent ${opts.parent})` : ''}: ${opts.reason}\n\nIt would receive its collaborators' messages and may answer their questions, pickers and MD Browser asks for you (never approvals, plans or process decisions). Allow?`);
    if (!ok) { return refuse('declined', 'The user declined: no supervisor was entered.'); }
    const supervisor: AgentSupervisor = { quest: run.quest, run: run.run, window: deps.windowId(), session: deps.session(run), since: deps.now().toISOString(), ...(opts.role ? { role: opts.role } : {}) };
    const r = deps.updateGroups((f) => claimSupervision(f, run.quest, group, supervisor, opts.parent));
    if (!r.ok) { return refusalText(r as AgentRuleRefusal); }
    deps.event('role', `${runText(run)} supervises ${group}${opts.parent ? ` (parent ${opts.parent})` : ''}`, [opts.reason]);
    return answer({ ok: true, group, supervisor: runText(run), ...(opts.parent ? { parent: opts.parent } : {}) });
}

export async function claimSupervisorRoleImpl(deps: AgentCollabDeps, input: { group?: string; parentGroup?: string; reason: string }): Promise<string> {
    const me = callerMember(deps);
    if (!me) { return refuse('noCaller', NO_CALLER); }
    const reason = String(input?.reason ?? '').trim();
    if (!reason) { return refuse('noReason', '`reason` says why the run supervises the group; the user reads it.'); }
    return claimSupervisorFor(deps, me, input?.group?.trim() || me.group, { ...(input?.parentGroup ? { parent: input.parentGroup } : {}), reason });
}

export async function releaseSupervisorRoleImpl(deps: AgentCollabDeps, input: { group?: string }): Promise<string> {
    const me = callerMember(deps);
    if (!me) { return refuse('noCaller', NO_CALLER); }
    const supervised = groupsSupervisedBy(deps.groups(), me);
    const name = input?.group?.trim() || (supervised.length === 1 ? supervised[0].name : undefined);
    if (!name) {
        return supervised.length ? refuse('ambiguousGroup', `${runText(me)} supervises ${supervised.map((g) => g.name).join(', ')}: name the group.`, { groups: supervised.map((g) => g.name) })
            : refuse('notASupervisor', `${runText(me)} supervises no group.`);
    }
    const group = supervised.find((g) => g.name === name);
    if (!group) { return refuse('notASupervisor', `${runText(me)} does not supervise ${name}.`); }
    const ended = loseSupervisor(deps, group, 'released');
    return answer({ ok: true, group: name, ended });
}

// ---------------------------------------------------------------------------
// The definitions
// ---------------------------------------------------------------------------

const GROUP_PROP = { group: { type: 'string', description: 'The group; default the caller\'s home group (a run working in several must name it).' } };

/** Filled in by tools/agentCollabLive.ts. */
let liveDeps: (() => AgentCollabDeps | undefined) | undefined;
export function setAgentCollabDeps(factory: (() => AgentCollabDeps | undefined) | undefined): void { liveDeps = factory; }
const withDeps = (fn: (deps: AgentCollabDeps) => Promise<string>): Promise<string> => {
    const deps = liveDeps?.();
    return deps ? fn(deps) : Promise.resolve(refuse('notAvailable', 'Agent collaboration is not running in this window.'));
};

export const GET_COLLABORATORS_TOOL: SharedToolDefinition<{ group?: string }> = {
    name: 'tomAi_getCollaborators', displayName: 'Get Collaborators',
    description: 'The caller\'s agent group (`group`, default its home group): its supervisor and collaborators, each with its run card (state, process position, current todo, leases, open exchanges), the parent, and whether you are its supervisor or a collaborator. A parent group\'s collaborators include its child groups\' supervisors. Refused: `noCaller`, `unknownGroup`, `ambiguousGroup` (with the groups), `notInGroup`.',
    tags: ['collaboration', 'tom-ai-chat'], readOnly: true,
    inputSchema: { type: 'object', properties: { ...GROUP_PROP } },
    execute: async (input) => withDeps((d) => getCollaboratorsImpl(d, input)),
};

export const SEND_TO_AGENT_TOOL: SharedToolDefinition<SendToAgentInput> = {
    name: 'tomAi_sendToAgent', displayName: 'Send to Agent',
    description: 'Send a message to another run in your agent group: a collaborator only to its supervisor (`to: "supervisor"`), a supervisor to a collaborator (`to: "<quest>/<run>"`). `kind`: `ask` (wants an answer), `tell` (none), `wait` (you wait for it). It reaches the addressee\'s waiting turn, else (with `urgent`, only when a running prompt would do wrong work) its running Agent SDK turn, else a message item at the front of its lane, else its quest\'s inbox: `delivered` waiting | urgent | queued | inbox | pending (its window delivers it). `ask` and `wait` wait for the answer (`waitForAnswer`, no timeout) and answer `{answer, data, from}`; `tell` answers `{exchangeId, delivered}`. Refused by the role rules: `onlyToSupervisor`, `notACollaborator`, `notInGroup`, `noSupervisor`, `unknownGroup`, `ambiguousGroup`.',
    tags: ['collaboration', 'tom-ai-chat'], readOnly: false,
    inputSchema: {
        type: 'object', required: ['to', 'kind', 'text'],
        properties: {
            to: { type: 'string', description: '`supervisor`, or `<quest>/<run>` (a supervisor to a collaborator).' },
            kind: { type: 'string', enum: ['ask', 'tell', 'wait'] },
            text: { type: 'string' },
            data: { description: 'Any JSON the addressee gets as `message-data`.' },
            waitForAnswer: { type: 'boolean', description: 'Wait for the answer. Default true for ask and wait.' },
            urgent: { type: 'boolean', description: 'Push into the addressee\'s running turn (Agent SDK); only when its running prompt would otherwise do wrong work.' },
            ...GROUP_PROP,
        },
    },
    execute: async (input) => withDeps((d) => sendToAgentImpl(d, input)),
};

export const ANSWER_AGENT_TOOL: SharedToolDefinition<{ exchangeId: string; text: string; data?: unknown }> = {
    name: 'tomAi_answerAgent', displayName: 'Answer Agent',
    description: 'Answer an exchange addressed to you (`exchangeId`, from the message: `message-exchange-id`): it is answered, and a sender waiting for it gets the answer at once. Refused: `unknownExchange`, `notTheAddressee`, `notOpen` (answered or closed, with its state), `tellHasNoAnswer`.',
    tags: ['collaboration', 'tom-ai-chat'], readOnly: false,
    inputSchema: { type: 'object', required: ['exchangeId', 'text'], properties: { exchangeId: { type: 'string' }, text: { type: 'string' }, data: { description: 'Any JSON for the sender.' } } },
    execute: async (input) => withDeps((d) => answerAgentImpl(d, input)),
};

export const CLOSE_EXCHANGE_TOOL: SharedToolDefinition<{ exchangeId: string; reason: string }> = {
    name: 'tomAi_closeExchange', displayName: 'Close Exchange',
    description: 'End an open exchange you sent or received, with a `reason` (a question no longer needed, handled otherwise). A sender waiting for it stops waiting. Refused: `unknownExchange`, `notYours`, `notOpen`, `noReason`.',
    tags: ['collaboration', 'tom-ai-chat'], readOnly: false,
    inputSchema: { type: 'object', required: ['exchangeId', 'reason'], properties: { exchangeId: { type: 'string' }, reason: { type: 'string' } } },
    execute: async (input) => withDeps((d) => closeExchangeImpl(d, input)),
};

export const GET_INBOX_TOOL: SharedToolDefinition<{ mode?: 'summary' | 'details'; group?: string }> = {
    name: 'tomAi_getInbox', displayName: 'Get Inbox',
    description: 'Your open exchanges (to you and from you, oldest first; `mode: details` with their full text and data); a supervisor\'s across all its groups, each naming its group, plus the open asks of its collaborators: questions, pickers and MD Browser asks it may answer with tomAi_answerForUser, the others marked `userOnly` (approvals, plans, asks of a queued process before the deputy hand-over). `group` narrows it.',
    tags: ['collaboration', 'tom-ai-chat'], readOnly: true,
    inputSchema: { type: 'object', properties: { mode: { type: 'string', enum: ['summary', 'details'] }, ...GROUP_PROP } },
    execute: async (input) => withDeps((d) => getInboxImpl(d, input)),
};

export const ANSWER_FOR_USER_TOOL: SharedToolDefinition<{ askId: string; answer: string; choice?: string }> = {
    name: 'tomAi_answerForUser', displayName: 'Answer for User',
    description: 'As a group\'s supervisor, answer a collaborator\'s open ask for the user (`askId` from tomAi_getInbox): a question with `answer` (and `choice`), a picker by an item\'s label (else `answer` as the user\'s own entry), an MD Browser ask by a button\'s id or label. Never a tool approval or plan proposal (`userOnly`); an ask raised inside a queued process waits for the user until the deputy setting hands it over (`queuedProcess`, DP-402). Refused also: `notASupervisor`, `notYourGroup`, `unknownAsk`, `noSuchChoice`, `askGone`. USER NOTIFICATIONS shows who answered.',
    tags: ['collaboration', 'tom-ai-chat'], readOnly: false,
    inputSchema: { type: 'object', required: ['askId', 'answer'], properties: { askId: { type: 'string' }, answer: { type: 'string' }, choice: { type: 'string', description: 'A picker item\'s label or an MD Browser button.' } } },
    execute: async (input) => withDeps((d) => answerForUserImpl(d, input)),
};

export const CLAIM_SUPERVISOR_ROLE_TOOL: SharedToolDefinition<{ group?: string; parentGroup?: string; reason: string }> = {
    name: 'tomAi_claimSupervisorRole', displayName: 'Claim Supervisor Role',
    description: 'Become the supervisor of an agent group (`group`, default your home group; created when missing), optionally under `parentGroup`. The user confirms (no timeout). One supervisor per group; one run may supervise several. Refused: `supervised` (naming the supervisor), `cycle` (a parent that would make one), `declined`, `noReason`. There is no supervisor across quests: questions across quests go quest master to quest master, then to the user.',
    tags: ['collaboration', 'tom-ai-chat'], readOnly: false,
    inputSchema: { type: 'object', required: ['reason'], properties: { ...GROUP_PROP, parentGroup: { type: 'string' }, reason: { type: 'string', description: 'Why; the user reads it.' } } },
    execute: async (input) => withDeps((d) => claimSupervisorRoleImpl(d, input)),
};

export const RELEASE_SUPERVISOR_ROLE_TOOL: SharedToolDefinition<{ group?: string }> = {
    name: 'tomAi_releaseSupervisorRole', displayName: 'Release Supervisor Role',
    description: 'End your supervisor role in a group (`group`; needed when you supervise several). The group stays without a supervisor: its open exchanges end with "no supervisor any more" and sends in it are refused until another run claims it. Refused: `notASupervisor`, `ambiguousGroup`.',
    tags: ['collaboration', 'tom-ai-chat'], readOnly: false,
    inputSchema: { type: 'object', properties: { ...GROUP_PROP } },
    execute: async (input) => withDeps((d) => releaseSupervisorRoleImpl(d, input)),
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const AGENT_COLLAB_TOOLS: SharedToolDefinition<any>[] = [
    GET_COLLABORATORS_TOOL, SEND_TO_AGENT_TOOL, ANSWER_AGENT_TOOL, CLOSE_EXCHANGE_TOOL, GET_INBOX_TOOL, ANSWER_FOR_USER_TOOL,
    CLAIM_SUPERVISOR_ROLE_TOOL, RELEASE_SUPERVISOR_ROLE_TOOL,
];
