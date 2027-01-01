/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention -- the live ports load the window's modules (classes among them) on use */
/**
 * The release master's watch, live (collab_execution 09_cex2; the service: services/releaseWatch.ts): the window's
 * releases still running from its quest's release todos, each release's snapshot from its release todo's state
 * (tomAi_getReleaseState), its `PRM`'s dependency changes, the release lease table, the windows' heartbeats, the queue
 * and the agent exchanges; the events routed like every release event (tools/release-todo-control-tools.ts
 * `liveReleaseEvent`), the check items queued into the release's lane. {@link startReleaseWatch} registers the timer
 * kind `quiet-check` and keeps the release timer groups in step (at start and on a todo-file change).
 */

import type { ReleaseWatchPorts, WatchedRelease } from '../services/releaseWatch';
import * as fs from 'fs';
import * as path from 'path';
import type { RiskReport, WatchDependency, WatchInput } from '../utils/releaseWatch';

const DONE_STATES = new Set(['done', 'missing']);

const queue = () => (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance;
/** Release events into the notification log (USER NOTIFICATIONS); nothing when it is not configured. */
function notify(drafts: Parameters<typeof import('../services/notificationLog').emitNotifications>[0]): void {
    try { (require('../services/notificationLog') as typeof import('../services/notificationLog')).emitNotifications(drafts); } catch { /* the log is not configured */ }
}
/** Where the release's reported deadlines are kept: machine-local, `_ai/local/release-watch.<product>@<version>.json`. */
const reportedFile = (release: string): string => {
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    return path.join(WsPaths.ai('local') ?? path.join(WsPaths.wsRoot ?? '.', '_ai', 'local'), `release-watch.${release.replace(/[^A-Za-z0-9@._-]/g, '_')}.json`);
};

const windowQuest = (): string => (require('../utils/workspacePaths') as typeof import('../utils/workspacePaths')).WsPaths.getWorkspaceQuestId() || '';

/** The releases of this window's quest whose release todo still runs (its release lease's rule: tools/leasesLive.ts). */
export function liveWatchedReleases(): WatchedRelease[] {
    const quest = windowQuest();
    if (!quest || quest === 'default') { return []; }
    const { liveTodoResolver } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
    const { liveReleaseTodoState } = require('./leasesLive') as typeof import('./leasesLive');
    const { releaseRunName } = require('../utils/processRuns') as typeof import('../utils/processRuns');
    const { liveReleaseControlPorts } = require('./release-todo-control-tools') as typeof import('./release-todo-control-tools');
    const { parseReleaseTodoRunRecord } = require('../utils/releaseTodoQueue') as typeof import('../utils/releaseTodoQueue');
    let records: Array<{ releaseTodo: string; way: string }> = [];
    try { records = liveReleaseControlPorts().records(quest).map((r) => parseReleaseTodoRunRecord(r.text)).filter((r): r is NonNullable<typeof r> => !!r); } catch { records = []; }
    const out: WatchedRelease[] = [];
    for (const t of liveTodoResolver().liveEntries(quest)) {
        const e = t.entry as Record<string, unknown>;
        const release = typeof e.release === 'string' ? e.release : '';
        const m = /^([a-z][a-z0-9_]*)@(\d+\.\d+\.\d+)$/.exec(release);
        if (e.group_kind !== 'release' || !m || typeof e.ref === 'string') { continue; }
        const id = String(e.id);
        if (liveReleaseTodoState(quest, id) !== 'active') { continue; }
        out.push({ release, quest, releaseTodo: id, lane: releaseRunName(m[1], m[2]), processWay: records.some((r) => r.releaseTodo === id && r.way === 'process') });
    }
    return out;
}

/** The release's dependency changes from its `PRM`. */
function dependenciesOf(release: string): WatchDependency[] {
    try {
        const { liveReleaseDeps, resolveRelease } = require('./spec-release-tools') as typeof import('./spec-release-tools');
        const { SpecDocument, specReleaseOfPrm } = require('tom_som_typescript_runtime') as typeof import('tom_som_typescript_runtime');
        const deps = liveReleaseDeps();
        const r = resolveRelease(deps, release);
        const parsed = specReleaseOfPrm(deps.service.model, SpecDocument.fromYaml(deps.store.readText(r.prm).text, deps.service.metaTree('PRM')));
        return (parsed?.dependencyChanges ?? []).map((d) => ({
            id: d.id, ...(d.title ? { title: d.title } : {}), ...(d.state ? { state: d.state } : {}), ...(d.status ? { status: d.status } : {}),
            ...(d.due ? { due: d.due } : {}), ...(d.byContract ? { byContract: d.byContract } : {}), ...(d.byImplementation ? { byImplementation: d.byImplementation } : {}),
            ...(d.interface ? { interface: d.interface } : {}), ...(d.provider ? { provider: d.provider } : {}),
        }));
    } catch { return []; }
}

/** The leases held by the release's lane that went stale (the named table: the release lease and the lane's own). */
async function staleLeasesOf(lane: string, now: Date): Promise<string[]> {
    try {
        const { liveReleaseLeasePorts } = require('./leasesLive') as typeof import('./leasesLive');
        const { isStale } = require('../utils/leaseTable') as typeof import('../utils/leaseTable');
        const p = liveReleaseLeasePorts();
        const repository = p?.namedRepository();
        if (!p || !repository) { return []; }
        const read = await p.store.read(repository);
        if (!read.ok) { return []; }
        return read.table.leases.filter((l) => l.holder.run === lane && isStale(l, now)).flatMap((l) => l.resources);
    } catch { return []; }
}

/** The quests holding open members of the release whose window is gone (no heartbeat for 90 seconds). */
function goneWindowsOf(quests: readonly string[], now: Date): string[] {
    try {
        const { hasToolPort, toolPort } = require('./toolPorts') as typeof import('./toolPorts');
        const { isWindowAlive } = require('../utils/windowHeartbeat') as typeof import('../utils/windowHeartbeat');
        if (!hasToolPort('windowStates')) { return []; }
        const states = toolPort('windowStates')();
        const here = windowQuest();
        return quests.filter((q) => q !== here && !states.some((s) => s.activeQuest === q && isWindowAlive(s, now.getTime())));
    } catch { return []; }
}

/** The live ports. */
export function liveReleaseWatchPorts(): ReleaseWatchPorts {
    return {
        releases: () => liveWatchedReleases(),
        input: async (r, now) => {
            const { getReleaseState } = require('../services/releaseTodoWriter') as typeof import('../services/releaseTodoWriter');
            const { liveReleaseTodoWriterPorts } = require('./release-todo-tools') as typeof import('./release-todo-tools');
            const state = getReleaseState(liveReleaseTodoWriterPorts(), { release: r.release });
            if (!state.ok) { return undefined; }
            const view = state.releaseTodo;
            const lanes = new Set([r.lane, ...view.phaseTodos.map((p) => p.run).filter((x): x is string => !!x)]);
            const items = queue().items;
            const open = [...new Set(view.phaseTodos.flatMap((p) => p.members.filter((m) => !DONE_STATES.has(m.state)).map((m) => m.quest)))];
            const messages = (require('./agentMessagesLive') as typeof import('./agentMessagesLive')).liveAgentMessages();
            const exchanges = (messages?.store.exchanges() ?? [])
                .filter((x) => x.state === 'open' && !x.answer && x.to.quest === r.quest && x.to.run === r.lane)
                .map((x) => ({ id: x.id, since: x.createdAt }));
            const input: Omit<WatchInput, 'now'> = {
                release: r.release, view,
                dependencies: dependenciesOf(r.release),
                staleLeases: await staleLeasesOf(r.lane, now),
                goneWindows: goneWindowsOf(open, now),
                running: items.filter((i) => lanes.has(i.run ?? 'default') && i.status === 'sending').map((i) => ({ item: i.id, since: i.startedAt ?? i.createdAt })),
                exchanges,
            };
            return input;
        },
        lane: (r) => {
            const own = queue().items.filter((i) => (i.run ?? 'default') === r.lane);
            const forMaster = own.filter((i) => i.agentMessage).map((i) => i.createdAt).sort();
            return {
                ...(forMaster.length ? { lastItemAt: forMaster.at(-1)! } : {}),
                checkWaiting: own.some((i) => i.agentMessage?.kind === 'check' && (i.status === 'pending' || i.status === 'staged')),
                error: own.some((i) => i.status === 'error'),
            };
        },
        quietMinutes: (r) => {
            const { processSettingsRuntime } = require('../services/processSettingsRuntime') as typeof import('../services/processSettingsRuntime');
            const { quietCheckMinutesOf } = require('../utils/releaseWatch') as typeof import('../utils/releaseWatch');
            let configured: unknown;
            try { configured = (require('../utils/sendToChatConfig') as typeof import('../utils/sendToChatConfig')).loadSendToChatConfig()?.releaseMaster?.quietCheckMinutes; } catch { configured = undefined; }
            return quietCheckMinutesOf(processSettingsRuntime.value(r.lane, 'releaseMaster.quietCheckMinutes'), configured);
        },
        sendEvent: (r, e) => {
            const { liveReleaseEvent } = require('./release-todo-control-tools') as typeof import('./release-todo-control-tools');
            liveReleaseEvent(r.quest, r.releaseTodo, e.text, { kind: e.kind, key: e.key, release: r.release });
            // A dependency change not agreed: the question for the user in USER NOTIFICATIONS (10_rcy10).
            if (e.kind === 'deadline-at-risk') { notify([(require('../services/releaseNotifications') as typeof import('../services/releaseNotifications')).dependencyGateDraft(r.release, r.quest, r.lane, e.key, e.text, e.entries)]); }
        },
        // The reports, machine-local in `_ai/local/` (the watch runs per window on this machine).
        loadReported: (r) => {
            try { return JSON.parse(fs.readFileSync(reportedFile(r.release), 'utf8')) as Record<string, RiskReport>; } catch { return undefined; }
        },
        saveReported: (release, reported) => {
            const file = reportedFile(release);
            try {
                if (!reported) { fs.rmSync(file, { force: true }); return; }
                fs.mkdirSync(path.dirname(file), { recursive: true });
                (require('../utils/atomicWrite') as typeof import('../utils/atomicWrite')).writeFileAtomic(file, `${JSON.stringify(reported, null, 2)}\n`);
            } catch { /* not kept: the next reload reports them once more */ }
        },
        queueCheck: async (r, text) => {
            const item = await queue().enqueue({
                originalText: text, agentMessage: { kind: 'check', from: 'extension', release: r.release },
                run: r.lane, runIsExplicit: true, initialStatus: 'pending', automatic: true,
            });
            return item.id;
        },
        answerOf: (id) => queue().getById(id)?.answerText,
        clearSession: (r) => {
            const { runSessionName } = require('../utils/runSessions') as typeof import('../utils/runSessions');
            const { hostPort } = require('../services/hostPorts') as typeof import('../services/hostPorts');
            hostPort('clearChatSession')(runSessionName('default', r.lane));
        },
        log: (line) => {
            try {
                const { emitNotifications } = require('../services/notificationLog') as typeof import('../services/notificationLog');
                emitNotifications([{ type: 'agentCollab', who: { kind: 'extension' }, user: { kind: 'release-watch', title: line } }]);
            } catch { /* the log is not configured */ }
        },
    };
}

/**
 * Start the watch in this window: the timer kind `quiet-check` handled, the release timer groups written for the
 * running releases and removed for those that ended. Answers the stop and the reconcile, which the window's todo-file
 * watcher calls on every change (extension.ts).
 */
export function startReleaseWatch(log: (line: string) => void = () => undefined): { stop: () => void; reconcile: () => void } {
    const { ReleaseWatch, QUIET_CHECK_KIND, reconcileReleaseTimerGroups } = require('../services/releaseWatch') as typeof import('../services/releaseWatch');
    const { TimerEngine } = require('../managers/timerEngine') as typeof import('../managers/timerEngine');
    const engine = TimerEngine.instance;
    const ports = liveReleaseWatchPorts();
    const watch = new ReleaseWatch(ports);
    const store = {
        groups: () => engine.groups,
        setGroup: (name: string, patch: Parameters<typeof engine.setGroup>[1]) => engine.setGroup(name, patch),
        addEntry: (spec: Parameters<typeof engine.addEntry>[0]) => engine.addEntry(spec),
        entries: () => engine.entries,
        removeGroup: (name: string) => engine.removeGroup(name),
    };
    const reconcile = (): void => {
        try {
            const r = reconcileReleaseTimerGroups(store, ports.releases());
            for (const release of r.removed) { watch.forget(release); }
            // A release run at its end (its release todo no longer active): USER NOTIFICATIONS (10_rcy10).
            const { releaseDoneDraft } = require('../services/releaseNotifications') as typeof import('../services/releaseNotifications');
            if (r.removed.length) { notify(r.removed.map((release) => releaseDoneDraft(release, windowQuest()))); }
            if (r.written.length || r.removed.length) { log(`Release timer groups: written ${r.written.join(', ') || '-'}; removed ${r.removed.join(', ') || '-'}`); }
        } catch (e) { log(`Release timer groups: not reconciled: ${(e as Error).message}`); }
    };
    const unhandle = engine.setKindHandler(QUIET_CHECK_KIND, async (entry, now) => {
        const r = watch.releaseOfRun(entry.run);
        if (!r) { return 'nothing new'; }
        const out = await watch.tick(r, now);
        return out.check === 'queue' ? 'queued' : out.check === 'in flight' ? 'in flight' : 'nothing new';
    });
    // The process setting releaseMaster.quietCheckMinutes is read on every tick: its mechanism needs no apply step.
    const { processSettingsRuntime } = require('../services/processSettingsRuntime') as typeof import('../services/processSettingsRuntime');
    const unregister = processSettingsRuntime.register('releaseMaster.quietCheckMinutes', { apply: () => undefined, restore: () => undefined });
    reconcile();
    return { stop: () => { unhandle(); unregister(); }, reconcile };
}
