/**
 * The live side of agent collaboration in this window (collab_execution 07_cex3): what the collaboration tools
 * (tools/agent-collab-tools.ts) read and write, the run cards written with the heartbeat, the `agent_role` aspect of
 * each item, and the check that takes a group's supervisor away when its window is gone. The store and the delivery
 * are tools/agentMessagesLive.ts's.
 *
 * - **Membership:** a run's home group is its chat variable `agent-group`, else the group of the release it works for
 *   (utils/agentGroups.ts `workedRelease`): its release lane's (`rel-<product>-<x>_<y>_<z>`: `<product>@<x.y.z>`), else
 *   the release of the todo its sending item works on — the release group when the release is this quest's, the
 *   partner group `<product>@<version>/<quest>` when the todo is a pointer whose record is another quest's — else
 *   `default` (`homeGroupOf`). This window's runs are read live, the other windows' from their run cards.
 * - **A release's groups** are set up by the release start and each partner placement and taken down when the release
 *   ends or is withdrawn ({@link setUpReleaseGroupHere}, {@link setUpPartnerGroupHere},
 *   {@link takeDownReleaseGroupsHere}, {@link reconcileReleaseGroups} every 30 seconds).
 * - **Open asks:** this window's own (userInteractions), the others' as they publish them, each with its quest and
 *   whether a queued process raised it.
 */

import { liveAgentMessages } from './agentMessagesLive';
import { DeputyAsks, type DeputyAskPorts, type HandableAsk } from '../services/deputyAsks';
import { liveProcessDefinitions } from '../services/queuedProcessLive';
import { readQuestDeputy } from '../managers/extensionConfigStore';
import { askCoveredByDeputy, resolveDeputySetting } from '../utils/deputySetting';
import { deputyPatienceOf } from '../utils/processDeputy';
import { deputyQuestionPrompt } from '../utils/deputyPrompts';
import { EXTENSION_SENDER } from '../utils/agentMessages';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { hasToolPort, toolPort } from './toolPorts';
import {
    loseSupervisor, RELEASE_ENDED_REASON, RELEASE_WITHDRAWN_REASON, setAgentCollabDeps, setUpPartnerGroup, setUpReleaseGroup, takeDownReleaseGroups,
    type AgentCollabDeps,
} from './agent-collab-tools';
import { currentInteractionRun, currentQueueItemId } from '../services/userWaits';
import { registerAskCancel } from '../services/askOwners';
import { userInteractions, type OpenInteraction } from '../services/userInteractions';
import { emitNotifications } from '../services/notificationLog';
import { listWindowInteractions, sendWindowRequest } from '../services/windowRequests';
import type { Exchange } from '../services/agentExchanges';
import {
    agentRoleChoice, emptyAgentGroups, endedReleaseGroups, groupsSupervisedBy, groupsWithGoneSupervisor, homeGroupOf, releaseGroupName, runText,
    workedRelease, type AgentGroupsFile, type AgentMember, type AgentRoleChoice, type AgentRunRef, type ReleaseGroupState,
} from '../utils/agentGroups';
import type { SupervisedAsk } from '../utils/agentAsks';
import { parseReleaseRunName } from '../utils/processRuns';
import { isWindowAlive } from '../utils/windowHeartbeat';
import { WsPaths } from '../utils/workspacePaths';

const windowQuest = (): string => WsPaths.getWorkspaceQuestId() || 'default';

/* eslint-disable @typescript-eslint/no-require-imports -- the queue, the process store and the chat variables load lazily: they import the tools' neighbours */
function queue(): import('../managers/promptQueueManager').PromptQueueManager | undefined {
    try { return (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance; } catch { return undefined; }
}
function runsHere(): string[] {
    try {
        const store = (require('../managers/processStateStore') as typeof import('../managers/processStateStore')).ProcessStateStore.instance;
        return (store?.runs() ?? []).map((r) => r.run);
    } catch { return []; }
}
function groupVariable(run: string): string | undefined {
    try {
        return (require('../managers/chatVariablesStore') as typeof import('../managers/chatVariablesStore')).ChatVariablesStore.instance.customOf(run, 'agent-group');
    } catch { return undefined; }
}
function setRoleSource(source: ((run: string) => string | undefined) | undefined): void {
    try { (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).setAgentRoleSource(source); } catch { /* no queue */ }
}
/* eslint-enable @typescript-eslint/no-require-imports */

/** The release of a todo of `quest` (through a pointer), cached for a minute: run cards and the role source ask often. */
const releaseCache = new Map<string, { at: number; value: { release: string; quest: string } | undefined }>();
function releaseOfTodoHere(quest: string, todo: string): { release: string; quest: string } | undefined {
    const key = `${quest}/${todo}`;
    const hit = releaseCache.get(key);
    if (hit && Date.now() - hit.at < 60_000) { return hit.value; }
    let value: { release: string; quest: string } | undefined;
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the todo manager imports the tools' neighbours
        const r = (require('../managers/questTodoManager') as typeof import('../managers/questTodoManager')).releaseOfTodo(quest, todo);
        if (r) { value = { release: r.release, quest: r.releaseTodoId.slice(0, r.releaseTodoId.indexOf('/')) }; }
    } catch { value = undefined; }
    releaseCache.set(key, { at: Date.now(), value });
    return value;
}

/** The home group of `run` of this window's quest. */
export function homeGroupHere(run: string): string {
    const quest = windowQuest();
    const variable = groupVariable(run);
    if (variable?.trim()) { return homeGroupOf({ quest, variable }); }
    const rel = parseReleaseRunName(run);
    const worked = workedRelease({
        quest,
        ...(rel ? { laneRelease: releaseGroupName(`${rel.product}@${rel.version}`) } : {}),
        currentTodo: rel ? undefined : queue()?.currentTodoOfRun(run),
        releaseOfTodo: (todo) => releaseOfTodoHere(quest, todo),
    });
    return homeGroupOf({ quest, ...(worked ? { release: worked } : {}) });
}

// ---------------------------------------------------------------------------
// A release's groups (relgroups1)
// ---------------------------------------------------------------------------

/** The release start: the release group, supervised by the release lane of this window. */
export function setUpReleaseGroupHere(release: string, quest: string, lane: string): boolean {
    const deps = liveAgentCollabDeps();
    if (!deps) { return false; }
    setUpReleaseGroup(deps, { release, quest, lane, window: deps.windowId(), session: `default@${lane}`, since: new Date().toISOString() });
    return true;
}

/**
 * A partner placement (`owner`'s window) or its acceptance (`partner`'s window): the partner group, supervised by the
 * partner quest's `quest-master` run — in this window when it is the partner's, else in the partner's open window
 * (none: no window recorded, so the supervisor is not lost for a closed window).
 */
export function setUpPartnerGroupHere(release: string, owner: string, partner: string): boolean {
    const deps = liveAgentCollabDeps();
    if (!deps) { return false; }
    const window = partner === windowQuest() ? deps.windowId() : (otherWindows().find((w) => w.alive && w.quest === partner)?.windowId ?? '');
    setUpPartnerGroup(deps, { release, owner, partner, supervisor: { quest: partner, run: 'quest-master', window, session: 'default@quest-master', since: new Date().toISOString() } });
    return true;
}

/** Take a release's groups down (or only `partner`'s group), their open exchanges ended with `reason`. */
export function takeDownReleaseGroupsHere(release: string, reason: string, partner?: string): { removed: string[]; ended: string[] } {
    const deps = liveAgentCollabDeps();
    return deps ? takeDownReleaseGroups(deps, release, reason, partner) : { removed: [], ended: [] };
}

/** Where a release of this window's quest stands for its groups: its release todo's state (the release lease's reading). */
function releaseGroupStateHere(release: string): ReleaseGroupState {
    /* eslint-disable @typescript-eslint/no-require-imports -- loaded lazily: these import the tools' neighbours */
    const { liveTodoResolver } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
    const { liveReleaseTodoState } = require('./leasesLive') as typeof import('./leasesLive');
    /* eslint-enable @typescript-eslint/no-require-imports */
    const quest = windowQuest();
    const todo = liveTodoResolver().liveEntries(quest).find((e) => e.entry.group_kind === 'release' && e.entry.release === release && typeof e.entry.ref !== 'string');
    return todo ? liveReleaseTodoState(quest, String(todo.entry.id)) : 'gone';
}

/** The groups of this window's quest's releases that ended or were withdrawn are taken down. Answers the releases. */
export function reconcileReleaseGroups(): string[] {
    const deps = liveAgentCollabDeps();
    if (!deps) { return []; }
    const ended = endedReleaseGroups(deps.groups(), windowQuest(), releaseGroupStateHere);
    for (const e of ended) { takeDownReleaseGroups(deps, e.release, e.why === 'withdrawn' ? RELEASE_WITHDRAWN_REASON : `${RELEASE_ENDED_REASON} (${e.why})`); }
    return ended.map((e) => e.release);
}

interface CardEntry { run: string; state?: string; detail?: string; position?: string; agent?: { group?: string } & Record<string, unknown> }
function otherWindows(): Array<{ windowId: string; quest: string; runs: CardEntry[]; alive: boolean }> {
    if (!hasToolPort('windowStates')) { return []; }
    const now = Date.now();
    return toolPort('windowStates')().map((s) => ({
        windowId: s.windowId, quest: s.activeQuest || s.workspace, alive: isWindowAlive(s, now),
        runs: Array.isArray((s as { runs?: unknown }).runs) ? (s as { runs: CardEntry[] }).runs : [],
    }));
}

function groups(): AgentGroupsFile { return liveAgentMessages()?.store.groups() ?? emptyAgentGroups(); }

/** Every run on this machine with its home group: this window's live, the other windows' from their cards. */
export function liveMembers(): AgentMember[] {
    const quest = windowQuest();
    const out: AgentMember[] = runsHere().map((run) => ({ quest, run, group: homeGroupHere(run) }));
    for (const w of otherWindows()) {
        if (!w.alive || w.quest === quest) { continue; }
        for (const r of w.runs) { if (r.agent?.group) { out.push({ quest: w.quest, run: r.run, group: r.agent.group }); } }
    }
    return out;
}

/** The run card of `run` of this window: home group, role, supervised groups with parents, open exchanges. */
export function runAgentCard(run: string): { group: string; role: string; supervises: Array<{ group: string; parent?: string }>; openExchanges: number } | undefined {
    const live = liveAgentMessages();
    if (!live) { return undefined; }
    const me: AgentMember = { quest: windowQuest(), run, group: homeGroupHere(run) };
    const file = live.store.groups();
    const supervises = groupsSupervisedBy(file, me).map((g) => ({ group: g.name, ...(g.parent ? { parent: g.parent } : {}) }));
    const open = live.store.exchanges().filter((x) => x.state === 'open' && (runText(x.to) === runText(me) || runText(x.from) === runText(me))).length;
    return { group: me.group, role: supervises.length ? 'supervisor' : 'collaborator', supervises, openExchanges: open };
}

/** The `agent_role` choice of `run` of this window, or undefined (the aspect is not sent). */
export function agentRoleOfRunHere(run: string): AgentRoleChoice | undefined {
    if (!liveAgentMessages()) { return undefined; }
    return agentRoleChoice(groups(), { quest: windowQuest(), run, group: homeGroupHere(run) });
}

/** Whether a queue item of this window belongs to a queued process (a process item or one its steps queued). */
function queuedProcessItem(id: string | undefined): boolean {
    if (!id) { return false; }
    const item = queue()?.getById(id);
    return !!item && (!!item.process || !!item.processChild || !!item.processItem);
}

/** The window's interactions as it publishes them: with its quest and whether a queued process raised each. */
export function publishedInteraction<T extends Pick<OpenInteraction, 'queueItemId'>>(view: T): T & { quest: string; queuedProcess?: true } {
    return { ...view, quest: windowQuest(), ...(queuedProcessItem(view.queueItemId) ? { queuedProcess: true as const } : {}) };
}

function asks(): SupervisedAsk[] {
    const own = userInteractions.list().filter((i) => !i.proxyOf).map((i) => {
        // An ask the deputy setting handed to a deputy (07_cex4): that run answers it.
        const handed = deputyAsks?.handedTo(i.id);
        return {
            id: i.id, kind: i.kind, run: i.run, quest: windowQuest(), title: i.title, data: i.data, ...(queuedProcessItem(i.queueItemId) ? { queuedProcess: true } : {}),
            ...(handed ? { handedTo: { quest: handed.quest, run: handed.run, deputy: handed.deputy } } : {}),
        };
    });
    const others = listWindowInteractions().flatMap((w) => w.interactions.map((i) => ({
        id: i.id, kind: i.kind, run: i.run, quest: i.quest ?? '', title: i.title, data: i.data, windowId: w.windowId, ...(i.queuedProcess ? { queuedProcess: true } : {}),
    })));
    return [...own, ...others.filter((a) => a.quest)];
}

function answerAsk(ask: SupervisedAsk, response: Record<string, unknown>): boolean {
    if (!ask.windowId) {
        const own = userInteractions.get(ask.id);
        if (!own?.respond) { return false; }
        own.respond(response);
        return true;
    }
    return sendWindowRequest(ask.windowId, { type: 'answerAsk', id: ask.id, response, from: 'supervisor' });
}

function event(kind: 'group' | 'role' | 'exchange', title: string, details?: string[]): void {
    try {
        emitNotifications([{ type: 'agentCollab', who: { kind: 'agent' }, user: { kind, title, ...(details?.length ? { details } : {}) } }]);
    } catch { /* the log is not configured */ }
}

async function confirm(question: string): Promise<boolean> {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the module runs in tests without vscode
    const vscode = require('vscode') as typeof import('vscode');
    return (await vscode.window.showWarningMessage(question, { modal: true }, 'Allow')) === 'Allow';
}

/** Wait for exchange `id` to be answered or closed: polled every second, ended when the turn is cancelled. */
function waitForExchange(id: string): Promise<Exchange | undefined> {
    return new Promise((resolve) => {
        let done = false;
        const finish = (x: Exchange | undefined): void => { if (done) { return; } done = true; clearInterval(timer); unregister(); resolve(x); };
        const timer = setInterval(() => {
            const x = liveAgentMessages()?.store.exchange(id);
            if (!x || x.state !== 'open') { finish(x); }
        }, 1_000);
        const unregister = registerAskCancel(() => finish(undefined));
    });
}

/** The live dependencies of the collaboration tools, or undefined before the store runs. */
export function liveAgentCollabDeps(): AgentCollabDeps | undefined {
    const live = liveAgentMessages();
    if (!live) { return undefined; }
    return {
        caller: () => ({ quest: windowQuest(), run: currentInteractionRun() }),
        windowId: () => live.windowId,
        session: (run) => {
            const item = queue()?.getById(currentQueueItemId() ?? '');
            return item?.session ?? `default@${run.run}`;
        },
        groups: () => live.store.groups(),
        updateGroups: (change) => live.store.updateGroups(change),
        members: liveMembers,
        card: (r) => {
            if (r.quest === windowQuest()) { return runAgentCard(r.run) as Record<string, unknown> | undefined; }
            const entry = otherWindows().find((w) => w.quest === r.quest)?.runs.find((x) => x.run === r.run);
            return entry ? { state: entry.state, ...(entry.detail ? { detail: entry.detail } : {}), ...(entry.position ? { position: entry.position } : {}), ...(entry.agent ?? {}) } : undefined;
        },
        store: live.store,
        send: (draft) => live.delivery.send(draft),
        waitForExchange,
        confirm,
        asks,
        answerAsk,
        event,
        now: () => new Date(),
    };
}

/**
 * The groups whose supervisor's window is gone for 90 seconds lose their supervisor (their open exchanges end with
 * "no supervisor any more"). Answers the groups.
 */
export function checkLostSupervisors(): string[] {
    const deps = liveAgentCollabDeps();
    if (!deps || !hasToolPort('windowStates')) { return []; }
    const states = toolPort('windowStates')();
    const now = Date.now();
    const alive = (windowId: string): boolean => windowId === deps.windowId() || states.some((s) => s.windowId === windowId && isWindowAlive(s, now));
    const gone = groupsWithGoneSupervisor(deps.groups(), alive);
    for (const g of gone) { loseSupervisor(deps, g, 'its window is gone (no heartbeat for 90 seconds)'); }
    return gone.map((g) => g.name);
}

/** How often the supervisors' windows are looked at. */
const LOST_SUPERVISOR_CHECK_MS = 30_000;

/** Activation: the tools get their live dependencies; a lost supervisor's groups are looked at every 30 seconds. */
export function registerAgentCollab(log: (text: string) => void = () => undefined): () => void {
    setAgentCollabDeps(liveAgentCollabDeps);
    setRoleSource(agentRoleOfRunHere);
    // Asks of agents in queued processes, handed to the deputy the setting names (07_cex4).
    deputyAsks = new DeputyAsks(liveDeputyAskPorts(log));
    const asksHere = deputyAsks;
    const unlisten = userInteractions.onChange((added, closed) => {
        if (added && !added.proxyOf) { try { asksHere.opened({ id: added.id, kind: added.kind, run: added.run, quest: windowQuest(), title: added.title, data: added.data, ...(added.queueItemId ? { queueItemId: added.queueItemId } : {}) }); } catch (err) { log(`Deputy: the ask ${added.id} was not looked at: ${String(err)}`); } }
        if (closed) { asksHere.closed(closed.interaction.id); }
    });
    const timer = setInterval(() => {
        try { const lost = checkLostSupervisors(); if (lost.length) { log(`Agent groups: ${lost.join(', ')} lost their supervisor (window gone)`); } } catch (err) {
            log(`Agent groups: the supervisor check failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        try { const ended = reconcileReleaseGroups(); if (ended.length) { log(`Agent groups: the groups of ${ended.join(', ')} taken down (the release ended)`); } } catch (err) {
            log(`Agent groups: the release groups check failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        // The deputies' patience (07_cex4): asks and process decisions unanswered too long go back to the user.
        try {
            const minutes = deputyPatienceOf(loadSendToChatConfig()?.collab?.deputyPatienceMinutes);
            const asksBack = asksHere.tick();
            const itemsBack = queue()?.checkDeputyPatience(minutes) ?? [];
            if (asksBack.length || itemsBack.length) { log(`Deputy: back to the user after ${minutes} min — ${[...asksBack, ...itemsBack].join(', ')}`); }
        } catch (err) { log(`Deputy: the patience check failed: ${err instanceof Error ? err.message : String(err)}`); }
    }, LOST_SUPERVISOR_CHECK_MS);
    return () => { clearInterval(timer); unlisten(); deputyAsks = undefined; setAgentCollabDeps(undefined); setRoleSource(undefined); };
}

let deputyAsks: DeputyAsks | undefined;

/** The deputy hand-over of this window (tests, diagnostics). */
export function liveDeputyAsks(): DeputyAsks | undefined { return deputyAsks; }

/** The text of an ask for its deputy: its questions, a picker's items, an MD Browser ask's file and buttons. */
function askText(ask: HandableAsk): string {
    const d = ask.data;
    if (Array.isArray(d.questions)) { return (d.questions as unknown[]).map((q, i) => `${i + 1}. ${String(q)}`).join('\n'); }
    if (Array.isArray(d.items)) { return `${String(d.prompt ?? '')}\n${(d.items as Array<{ label?: string }>).map((i) => `- ${i.label ?? ''}`).join('\n')}`; }
    if (Array.isArray(d.buttons)) { return `The document ${String(d.file ?? '')}; its buttons: ${(d.buttons as Array<{ id?: string; label?: string }>).map((b) => `${b.label ?? b.id} (${b.id})`).join(', ')}`; }
    return ask.title;
}

/** The live ports of the deputy hand-over: the queue, the levels of the setting, the panel. */
function liveDeputyAskPorts(log: (text: string) => void): DeputyAskPorts {
    return {
        setting: (ask) => {
            const q = queue();
            const item = ask.queueItemId ? q?.getById(ask.queueItemId) : undefined;
            const parent = item?.processChild ? q?.getById(item.processChild.item) : undefined;
            if (!askCoveredByDeputy(item)) { return undefined; }
            const processId = item?.process?.id ?? parent?.process?.id;
            const def = processId ? liveProcessDefinitions().get(processId) : undefined;
            const run = item?.run ?? 'default';
            return resolveDeputySetting({
                process: (def as { settings?: { deputy?: unknown } } | undefined)?.settings?.deputy,
                run: q && q.hasOwnRunSettings(run) ? q.runQueueSettings(run).deputy : undefined,
                quest: readQuestDeputy(windowQuest()),
                workspace: loadSendToChatConfig()?.deputy,
            });
        },
        handOver: async (ask, target) => {
            const q = queue();
            if (!q) { return undefined; }
            const text = deputyQuestionPrompt({ kind: 'ask', deputy: target.deputy, item: ask.queueItemId ?? '', ask: { id: ask.id, kind: ask.kind, title: ask.title, text: askText(ask) } });
            const queued = await q.enqueue({
                originalText: text, run: target.run, runIsExplicit: true, role: target.role, initialStatus: 'pending', automatic: true,
                agentMessage: { kind: 'deputy-question', from: EXTENSION_SENDER, data: { ask: ask.id, deputy: target.deputy } },
            });
            log(`Deputy: the ask ${ask.id} of ${ask.run} handed to ${target.deputy} (item ${queued.id} in ${target.run})`);
            return queued.id;
        },
        withdraw: (itemId) => {
            const item = queue()?.getById(itemId);
            if (!item || item.status === 'sending' || item.status === 'sent') { return false; }
            queue()?.remove(itemId);
            return true;
        },
        note: (askId, text) => { userInteractions.annotate(askId, text); },
        patienceMinutes: () => deputyPatienceOf(loadSendToChatConfig()?.collab?.deputyPatienceMinutes),
        now: () => new Date(),
        setTimer: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
    };
}

export type { AgentRunRef };
