/* eslint-disable @typescript-eslint/no-require-imports -- the stores, the queue and the tools load on use */
/**
 * A release as the live views read it, shared by AGENT COLLABORATION (handlers/agentCollaboration-handler.ts) and the
 * RELEASE EXPLORER (handlers/releaseExplorer-handler.ts): the release todo's state (tomAi_getReleaseState's view),
 * the release's Notify names in the notification store, the release master's timing (its quiet check, the last
 * event), and the RELEASE EXPLORER's inputs of the sections taken over from the plan's FEATURE EXPLORER
 * ({@link liveExplorerExtras}, collab_execution 10_cex6; the model: utils/releaseExplorerExtras.ts).
 *
 * Each reader answers what it can and leaves out what it cannot read (a store not open, a tool not loaded): a view is
 * never stopped by one missing source.
 */

import type { ExplorerExtrasInput } from '../utils/releaseExplorerModel';
import type { ActivityEntry, LaneItem, MemberDetail, ResourceUse } from '../utils/releaseExplorerExtras';
import type { ReleaseModel } from '../utils/releaseView';
import type { ReleaseTodoView } from '../utils/releaseTodoView';

const DONE = new Set(['completed', 'cancelled']);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** The release todo's state of `release` (tomAi_getReleaseState's view), or undefined. */
export function liveReleaseState(release: string): ReleaseTodoView | undefined {
    try {
        const { liveReleaseTodoWriterPorts } = require('../tools/release-todo-tools') as typeof import('../tools/release-todo-tools');
        const { getReleaseState } = require('../services/releaseTodoWriter') as typeof import('../services/releaseTodoWriter');
        const r = getReleaseState(liveReleaseTodoWriterPorts(), { release });
        return r.ok ? r.releaseTodo : undefined;
    } catch { return undefined; }
}

/** The release's entries in the notification store (its Notifies). */
export function liveNotifications(release: string): Array<{ name: string; at: string }> {
    try { return (require('../services/notificationStore') as typeof import('../services/notificationStore')).notificationStore()?.list({ release }) ?? []; } catch { return []; }
}

/** The release's Notify names. */
export function liveNotified(release: string): string[] {
    return liveNotifications(release).map((e) => e.name);
}

/** The release's quiet check (its timer group's `quiet-check` entry). */
function quietCheckOf(release: string): { lastAt?: string; everyMinutes?: number } | undefined {
    try {
        const { TimerEngine } = require('../managers/timerEngine') as typeof import('../managers/timerEngine'); // eslint-disable-line @typescript-eslint/naming-convention
        const { releaseTimerGroupName } = require('../utils/timerGroups') as typeof import('../utils/timerGroups');
        const at = release.indexOf('@');
        const group = releaseTimerGroupName(release.slice(0, at), release.slice(at + 1));
        const qc = TimerEngine.instance?.entries.find((e) => e.group === group && e.kind === 'quiet-check');
        return qc ? { ...(qc.lastSentAt ? { lastAt: qc.lastSentAt } : {}), ...(qc.intervalMinutes ? { everyMinutes: qc.intervalMinutes } : {}) } : undefined;
    } catch { return undefined; }
}

/** The release master's timing: its quiet check and the release's last event. */
export function liveReleaseTiming(release: string): { quietCheck?: { lastAt?: string; everyMinutes?: number }; lastEvent?: string } {
    const qc = quietCheckOf(release);
    const lastEvent = liveNotifications(release).map((e) => e.at).sort().pop();
    return { ...(qc ? { quietCheck: qc } : {}), ...(lastEvent ? { lastEvent } : {}) };
}

/** The quest keeper's daily heartbeat times of this window's timers. */
function heartbeatTimes(): string[] {
    try {
        const { TimerEngine } = require('../managers/timerEngine') as typeof import('../managers/timerEngine'); // eslint-disable-line @typescript-eslint/naming-convention
        const { HEARTBEAT_GROUP } = require('../services/questKeeperHeartbeat') as typeof import('../services/questKeeperHeartbeat');
        return (TimerEngine.instance?.entries ?? []).filter((e) => e.group === HEARTBEAT_GROUP && e.enabled).flatMap((e) => (e.scheduledTimes ?? []).filter((t) => !t.date).map((t) => t.time));
    } catch { return []; }
}

// ---------------------------------------------------------------------------
// The RELEASE EXPLORER's extras (10_cex6)
// ---------------------------------------------------------------------------

interface Todo { quest: string; id: string; entry: Record<string, unknown> }

function todoOf(quest: string, id: string): Todo | undefined {
    const { findTodoById } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
    const t = findTodoById(quest, id) as unknown as Record<string, unknown> | undefined;
    return t ? { quest, id, entry: t } : undefined;
}

const qualify = (ref: string, quest: string): string => (ref.includes('/') ? ref : `${quest}/${ref}`);

/** A board member's todos: the member itself when it is a todo, else its members (one level). */
function todosOf(member: Todo): Todo[] {
    const members = list(member.entry.comprised_of);
    if (!members.length) { return [member]; }
    return members.flatMap((m) => {
        const [q, id] = qualify(m, member.quest).split('/');
        const t = todoOf(q, id);
        return t ? [t] : [];
    });
}

/** The lease holder of `resource` in the tables RESOURCE LEASES read last. */
function leaseHolderOf(resource: string): { holder: string; stale: boolean; renewedAt: string } | undefined {
    try {
        const { lastReadLeaseTables } = require('./resourceLeases-handler') as typeof import('./resourceLeases-handler');
        const { isStale, resourcesOverlap } = require('../utils/leaseTable') as typeof import('../utils/leaseTable');
        for (const t of lastReadLeaseTables()) {
            if (!t.ok) { continue; }
            const l = t.table.leases.find((x) => x.resources.some((r) => { try { return resourcesOverlap(r, resource); } catch { return r === resource; } }));
            if (l) { return { holder: `${l.holder.quest}/${l.holder.run}${l.holder.todo ? `/${l.holder.todo}` : ''}`, stale: isStale(l, new Date()), renewedAt: l.renewedAt }; }
        }
    } catch { /* no table read */ }
    return undefined;
}

/** The review state of a member: its setting, its last verdict; whether it reached the round limit. */
function reviewOfMember(quest: string, id: string, run: string): { text?: string; limit: boolean } {
    try {
        const { liveReviewToolPorts } = require('../tools/review-tools') as typeof import('../tools/review-tools');
        const { resolveReviewFor } = require('../services/reviewTodos') as typeof import('../services/reviewTodos');
        const { lastVerdict, limitReached } = require('../utils/reviewRecords') as typeof import('../utils/reviewRecords');
        const { reviewLine } = require('../utils/reviewSetting') as typeof import('../utils/reviewSetting');
        const ports = liveReviewToolPorts();
        const setting = resolveReviewFor(ports, quest, id, run);
        if (!setting.review) { return { text: reviewLine(setting), limit: false }; }
        const state = ports.readState(quest, id);
        const last = lastVerdict(state);
        return { text: last ? `${last} (round ${state.rounds.length})` : 'no verdict yet', limit: limitReached(state) };
    } catch { return { limit: false }; }
}

/** The effective revisioning mode of a member with its source. */
function modeOf(quest: string, id: string, isGroup: boolean, run: string): string | undefined {
    try {
        const { liveUnitMode } = require('../services/revisioningModeLookup') as typeof import('../services/revisioningModeLookup');
        const m = liveUnitMode(quest, { kind: isGroup ? 'group' : 'todo', id }, run);
        return `${m.mode} (${m.source}${m.from ? ` ${m.from}` : ''})`;
    } catch { return undefined; }
}

/** This window's queue items in `lanes`. */
function laneItems(lanes: ReadonlySet<string>): LaneItem[] {
    try {
        const { PromptQueueManager } = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager'); // eslint-disable-line @typescript-eslint/naming-convention
        const { itemRun } = require('../utils/queueLanes') as typeof import('../utils/queueLanes');
        const { processTodoOf } = require('../utils/processItem') as typeof import('../utils/processItem');
        const q = PromptQueueManager.instance;
        const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths'); // eslint-disable-line @typescript-eslint/naming-convention
        const quest = WsPaths.getWorkspaceQuestId() ?? '';
        return q.items.filter((i) => lanes.has(itemRun(i))).map((i) => {
            const pattern = i.todoIdPattern && !/[*,]/.test(i.todoIdPattern) ? i.todoIdPattern : undefined;
            return {
                id: i.id, run: itemRun(i), status: i.status, title: (i.originalText ?? '').split('\n')[0].slice(0, 80),
                ...(i.process ? { phaseTodo: processTodoOf(i.process, quest)[1] } : {}),
                ...(i.processProgress?.sent?.position ? { position: i.processProgress.sent.position } : {}),
                ...(pattern ? { member: qualify(pattern, quest) } : {}),
                ...(i.leaseWork?.wait ? { leaseWait: i.leaseWork.wait.text } : {}),
                ...(i.error ? { error: i.error } : {}),
            };
        });
    } catch { return []; }
}

/** The release's history from the branch log, the resource log, the notification store and log, the quiet check. */
function activityOf(release: ReleaseModel, lanes: ReadonlySet<string>, groupOfTodo: ReadonlyMap<string, string>): ActivityEntry[] {
    const out: ActivityEntry[] = [];
    try {
        const { machineBranchStore } = require('../services/branchStore') as typeof import('../services/branchStore');
        for (const e of machineBranchStore()?.entries() ?? []) {
            if (e.release !== release.ref) { continue; }
            out.push({ at: e.at, kind: e.action === 'review' ? 'review' : 'branch', text: `${e.action} ${e.repository}${e.branch ? ` ${e.branch}` : ''}${e.detail ? ` — ${e.detail}` : ''}` });
        }
    } catch { /* no branch store */ }
    try {
        const { resourceLog } = require('../services/resourceLog') as typeof import('../services/resourceLog');
        for (const e of resourceLog()?.entries() ?? []) {
            if (!e.run || !lanes.has(e.run)) { continue; }
            out.push({ at: e.at, kind: 'lease', ...(e.quest ? { quest: e.quest } : {}), text: `${e.kind} ${(e.resources ?? []).join(', ')}${e.holder ? ` (${e.holder})` : ''}${e.detail ? ` — ${e.detail}` : ''}` });
        }
    } catch { /* no resource log */ }
    for (const n of liveNotifications(release.ref)) { out.push({ at: n.at, kind: 'notify', text: `Notify ${n.name}` }); }
    const qc = quietCheckOf(release.ref);
    if (qc?.lastAt) { out.push({ at: qc.lastAt, kind: 'quiet check', text: 'the release master\'s quiet check ran' }); }
    try {
        const log = require('../services/notificationLog') as typeof import('../services/notificationLog');
        const file = log.notificationLogFile();
        for (const e of file ? log.readNotificationEvents(file) : []) {
            if (e.todo) {
                const ref = `${e.todo.quest ?? e.quest}/${e.todo.id}`;
                const group = groupOfTodo.get(ref);
                if (!group) { continue; }
                out.push({ at: e.at, kind: 'todo', quest: e.todo.quest ?? e.quest, group, text: `${e.type} ${ref}${e.todo.title ? ` — ${e.todo.title}` : ''}` });
            } else if (e.type === 'agentCollab' && [e.user?.title, ...(e.user?.details ?? [])].some((t) => typeof t === 'string' && t.includes(release.ref))) {
                out.push({ at: e.at, kind: 'exchange', quest: e.quest, text: e.user?.title ?? 'agent collaboration' });
            } else if ((e.type === 'itemQueued' || e.type === 'queueHolding') && lanes.has(e.run)) {
                out.push({ at: e.at, kind: 'queue', quest: e.quest, text: `${e.type} in ${e.run}${e.user?.title ? `: ${e.user.title}` : ''}` });
            }
        }
    } catch { /* no notification log */ }
    return out;
}

/** The open asks of the release's lanes, and of rows about the release. */
function asksOf(release: ReleaseModel, lanes: ReadonlySet<string>): ExplorerExtrasInput['asks'] {
    try {
        const { currentUserRows } = require('./userNotifications-handler') as typeof import('./userNotifications-handler');
        return currentUserRows().filter((r) => r.state === 'open' && r.type === 'askOpened' && (lanes.has(r.run) || r.title.includes(release.ref)))
            .map((r) => ({ id: r.key ?? r.id, title: r.title, run: r.run }));
    } catch { return []; }
}

/** Release branches whose last BRANCH LOG entry stopped at conflicts. */
function conflictsOf(release: ReleaseModel): ExplorerExtrasInput['conflicts'] {
    try {
        const { machineBranchStore } = require('../services/branchStore') as typeof import('../services/branchStore');
        const last = new Map<string, { repository: string; branch: string; action: string; detail?: string }>();
        for (const e of machineBranchStore()?.entries() ?? []) {
            if (e.release === release.ref && e.branch) { last.set(`${e.repository}\u0000${e.branch}`, { repository: e.repository, branch: e.branch, action: e.action, ...(e.detail ? { detail: e.detail } : {}) }); }
        }
        return [...last.values()].filter((x) => x.action === 'conflicts').map(({ action: _a, ...rest }) => rest);
    } catch { return []; }
}

/** The inputs of the RELEASE EXPLORER's sections taken over from the plan's FEATURE EXPLORER (10_cex6). */
export async function liveExplorerExtras(release: ReleaseModel): Promise<ExplorerExtrasInput> {
    const state = liveReleaseState(release.ref);
    const { releaseRunName } = require('../utils/processRuns') as typeof import('../utils/processRuns');
    let lane = '';
    try { lane = releaseRunName(release.product, release.version); } catch { lane = ''; }
    const lanes = new Set([lane, ...(state?.phaseTodos ?? []).map((p) => p.run ?? '')].filter(Boolean));
    const memberDetails: Record<string, MemberDetail> = {};
    const groupOfTodo = new Map<string, string>();
    const dependencies: Array<{ from: string; to: string }> = [];
    const resources: ResourceUse[] = [];
    const reviewLimits: string[] = [];
    const needsOf = async (quest: string, id: string): Promise<{ resources: string[]; source: string }> => {
        try { return await (require('../tools/leasesLive') as typeof import('../tools/leasesLive')).liveTodoLeaseNeeds(quest, id); } catch { return { resources: [], source: 'none' }; }
    };
    const depsByMember = new Map<string, string[]>();
    for (const [phaseIndex, ph] of release.phaseTodos.entries()) {
        for (const m of ph.members) {
            const member = todoOf(m.quest, m.id);
            groupOfTodo.set(m.ref, m.ref);
            if (!member) { continue; }
            const isGroup = list(member.entry.comprised_of).length > 0 || member.entry.status === 'group';
            const todos = isGroup ? todosOf(member) : [member];
            const own = await needsOf(m.quest, m.id);
            for (const r of own.resources) { resources.push({ resource: r, ref: m.ref, title: m.title, phase: phaseIndex, phaseLabel: ph.releasePhase ?? ph.title, source: own.source }); }
            const todoRows: MemberDetail['todos'] = [];
            for (const t of todos) {
                const ref = `${t.quest}/${t.id}`;
                groupOfTodo.set(ref, m.ref);
                const needs = t === member ? own : await needsOf(t.quest, t.id);
                const held = needs.resources.map(leaseHolderOf).find((x) => !!x);
                todoRows.push({ ref, title: str(t.entry.title) ?? t.id, status: str(t.entry.status) ?? '?', resources: needs.resources, ...(held ? { claim: `held by ${held.holder}` } : {}) });
            }
            const deps = [member, ...(isGroup ? todos : [])].flatMap((t) => [...list(t.entry.dependencies), ...list(t.entry.blocked_by)].map((d) => qualify(d, t.quest)));
            depsByMember.set(m.ref, deps);
            const review = reviewOfMember(m.quest, m.id, lane);
            if (review.limit) { reviewLimits.push(m.ref); }
            const mode = modeOf(m.quest, m.id, isGroup, lane);
            const done = todos.filter((t) => DONE.has(String(t.entry.status))).length;
            memberDetails[m.ref] = {
                ...(isGroup ? { progress: { done, total: todos.length } } : {}),
                ...(mode ? { mode } : {}), ...(review.text ? { review: review.text } : {}),
                repositories: (require('../utils/releaseExplorerExtras') as typeof import('../utils/releaseExplorerExtras')).repositoriesOf(todoRows.flatMap((t) => t.resources)),
                todos: todoRows,
            };
        }
    }
    // A dependency on a todo is one on the board member holding it.
    for (const [from, deps] of depsByMember) {
        for (const d of deps) { const to = groupOfTodo.get(d); if (to && to !== from) { dependencies.push({ from, to }); } }
    }
    const leases: Record<string, string> = {};
    const staleLeases: Array<{ resource: string; holder: string; renewedAt: string }> = [];
    for (const r of new Set(resources.map((x) => x.resource))) {
        const h = leaseHolderOf(r);
        if (!h) { continue; }
        leases[r] = `${h.holder}${h.stale ? ' (stale)' : ''}`;
        if (h.stale) { staleLeases.push({ resource: r, holder: h.holder, renewedAt: h.renewedAt }); }
    }
    let review: string | undefined;
    if (state?.releaseTodo) {
        try {
            const { liveReviewToolPorts } = require('../tools/review-tools') as typeof import('../tools/review-tools');
            const { resolveReviewFor } = require('../services/reviewTodos') as typeof import('../services/reviewTodos');
            const { reviewLine } = require('../utils/reviewSetting') as typeof import('../utils/reviewSetting');
            review = reviewLine(resolveReviewFor(liveReviewToolPorts(), state.quest, state.releaseTodo, lane));
        } catch { review = undefined; }
    }
    const qc = quietCheckOf(release.ref);
    return {
        ...(state ? { state } : {}), ...(review ? { review } : {}),
        timers: { ...(qc ? { quietCheck: qc } : {}), heartbeatTimes: heartbeatTimes() },
        now: new Date().toISOString(),
        memberDetails, items: laneItems(lanes), notified: liveNotified(release.ref), dependencies, resources, leases,
        activity: activityOf(release, lanes, groupOfTodo), reviewLimits, conflicts: conflictsOf(release), staleLeases, asks: asksOf(release, lanes),
    };
}
