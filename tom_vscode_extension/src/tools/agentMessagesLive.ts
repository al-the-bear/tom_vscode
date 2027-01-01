/**
 * The live agent messages of this window (collab_execution 07_cex2): the machine's exchange store
 * `<globalStorage>/collab/` (services/agentExchanges.ts), the delivery over this window's queue
 * (services/agentMessageDelivery.ts), the watcher that delivers what the store gets for this window's quest, the
 * supervisors' reminder timer, and the hook that closes a `tell` whose item was sent. Started at activation
 * ({@link startAgentMessages}); the exchange tools (07_cex3) use {@link liveAgentMessages}. The release events'
 * lane digests are kept in the machine-local `_ai/local/` (services/releaseEventDigestStore.ts); the queue reaches
 * them through services/releaseEventHooks.ts (a stage's digest, the inbox intake). A dependency update placed in
 * this window is run by the window itself (relevt3, services/dependencyAutoSync.ts: the delivery's `takeEvent`).
 */

import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';

import { toolPort, hasToolPort } from './toolPorts';
import { AgentExchangeStore, watchAgentExchanges } from '../services/agentExchanges';
import { AgentMessageDelivery, type AgentMessageDeliveryPorts } from '../services/agentMessageDelivery';
import { mergeDependencyUpdate } from '../services/dependencyEvents';
import { DependencyAutoSync, type DependencyAutoSyncPorts } from '../services/dependencyAutoSync';
import { addToDigestFile, takeDigest } from '../services/releaseEventDigestStore';
import { setReleaseEventHooks } from '../services/releaseEventHooks';
import { combineEvents } from '../utils/agentMessages';
import { withDigestBlock } from '../utils/releaseEventDigest';
import { ensureQueueFolder } from '../storage/queueFileStorage';
import { groupsSupervisedBy, type AgentRunRef } from '../utils/agentGroups';
import { reminderMinutesOf } from '../utils/agentMessages';
import { inboxFileName, writeInboxFile } from '../utils/questInbox';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { liveWindowsOf } from '../utils/windowHeartbeat';
import { WsPaths } from '../utils/workspacePaths';

/** How often the reminders are looked at. */
const REMINDER_TICK_MS = 30_000;

let live: { store: AgentExchangeStore; delivery: AgentMessageDelivery; windowId: string } | undefined;
/** The dependency updates this window runs itself (relevt3). */
let autoSync: DependencyAutoSync | undefined;

/** The live ports of the automatic dependency update: the sync tool's code, this window's queue and delivery. */
function liveAutoSyncPorts(delivery: AgentMessageDelivery, log: (line: string) => void): DependencyAutoSyncPorts {
    return {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- the release tools load the SOM runtime
        sync: async (release) => (require('./release-dependency-tools') as typeof import('./release-dependency-tools')).liveSyncDependencies(release),
        // A step of the release that writes its PRM: a process prompt sending in the release's lane.
        stepWritesPrm: (_release, run) => (queue()?.items ?? []).some((i) => (i.run ?? 'default') === run && i.status === 'sending' && !i.agentMessage && !!(i.processRun || i.process)),
        place: (run, body, meta) => delivery.placeEvent(run, body, meta),
        record: (release, quest, run, line) => {
            log(`Dependency update: ${line}`);
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports -- the notification log is configured at activation
                const { emitNotifications } = require('../services/notificationLog') as typeof import('../services/notificationLog');
                // eslint-disable-next-line @typescript-eslint/no-require-imports -- pure drafts
                const { dependencySyncedDraft } = require('../services/releaseNotifications') as typeof import('../services/releaseNotifications');
                emitNotifications([dependencySyncedDraft(release, quest, run, line)]);
            } catch { /* the log is not configured */ }
        },
        log,
        setTimer: (ms, fn) => { const t = setTimeout(fn, ms); t.unref?.(); return { cancel: () => clearTimeout(t) }; },
        now: () => new Date(),
    };
}

/** This window's store and delivery; undefined before activation started them. */
export function liveAgentMessages(): { store: AgentExchangeStore; delivery: AgentMessageDelivery; windowId: string } | undefined {
    return live;
}

function queue(): import('../managers/promptQueueManager').PromptQueueManager | undefined {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the queue imports the tools' neighbours
        return (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance;
    } catch { return undefined; }
}

const windowQuest = (): string => WsPaths.getWorkspaceQuestId() || '';

/** Where the lane digests are kept: the machine-local `_ai/local/`. */
const digestFolder = (): string | undefined => WsPaths.ai('local');

/** Whether a process of this window's quest is in progress in lane `run` (its next prompt takes the lane's digest). */
function processInProgress(run: string): boolean {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the todo processes read the todo files
        const { listTodoProcesses } = require('../managers/todoProcessPositions') as typeof import('../managers/todoProcessPositions');
        return listTodoProcesses(windowQuest() || 'default').some((r) => r.run === run && r.levels[0]?.completed !== true);
    } catch { return false; }
}

/** The live ports of the delivery. */
function livePorts(store: AgentExchangeStore, windowId: string): AgentMessageDeliveryPorts {
    return {
        store,
        windowQuest,
        questWindowOpen: (quest) => quest === windowQuest() || (hasToolPort('windowStates') && liveWindowsOf(toolPort('windowStates')(), quest, Date.now()).length > 0),
        queue: {
            waitingItem: (run) => queue()?.waitingItemOfRun(run)?.id,
            runningTaker: (run) => queue()?.runningMessageTakerOfRun(run)?.id,
            messageWaiting: (id, text) => queue()?.messageWaitingItem(id, text).ok === true,
            messageRunning: (id, text) => queue()?.messageRunningItem(id, text).ok === true,
            enqueue: async (run, body, meta, opts) => {
                const q = queue();
                if (!q) { throw new Error('The prompt queue is not running in this window.'); }
                // `message`: the queue-position rule puts it at the front of its lane, behind a sending item (utils/queuePositionRule.ts).
                const item = await q.enqueue({ originalText: body, agentMessage: meta, run, runIsExplicit: true, initialStatus: 'pending', automatic: true, ...(opts?.front ? { message: true } : {}) });
                return item.id;
            },
            waitingMessages: (run) => (queue()?.waitingMessagesOfRun(run) ?? []).map((i) => ({ id: i.id, agentMessage: i.agentMessage })),
            replaceReminder: (id, body, exchanges) => queue()?.replaceReminder(id, body, exchanges) ?? false,
        },
        toInbox: (quest, run, body, meta) => {
            const folder = ensureQueueFolder();
            if (!folder) { throw new Error('There is no queue folder (no workspace open).'); }
            const host = os.hostname();
            writeInboxFile(folder, inboxFileName(host, quest, new Date(), randomUUID().slice(0, 8)), {
                text: body, run, agentMessage: meta,
                from: { quest: windowQuest() || 'default', windowId, host, sentAt: new Date().toISOString() },
            });
        },
        supervisorsHere: () => {
            const quest = windowQuest();
            const seen = new Map<string, AgentRunRef>();
            for (const g of store.groups().groups) {
                if (g.supervisor?.quest === quest) { seen.set(g.supervisor.run, { quest, run: g.supervisor.run }); }
            }
            return [...seen.values()].filter((r) => groupsSupervisedBy(store.groups(), r).length > 0);
        },
        reminderMinutes: () => reminderMinutesOf(loadSendToChatConfig()?.collab?.reminderMinutes),
        now: () => new Date(),
        digest: {
            holds: (run) => !!digestFolder() && processInProgress(run),
            add: (run, event) => { const folder = digestFolder(); if (folder) { addToDigestFile(folder, windowQuest() || 'default', run, event); } },
        },
        setTimer: (ms, fn) => { setTimeout(fn, ms).unref?.(); },
        combineEvents: (waiting, next) => mergeDependencyUpdate(waiting, next) ?? combineEvents(waiting, next),
        takeEvent: (_run, _body, meta) => autoSync?.take(_run, meta) ?? false,
        releaseStatus: (release) => {
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports -- the release tools load the SOM runtime
                const { liveReleaseDeps, resolveRelease } = require('./spec-release-tools') as typeof import('./spec-release-tools');
                return resolveRelease(liveReleaseDeps(), release).facts.status ?? undefined;
            } catch { return undefined; }
        },
    };
}

/** Activation: the store, the delivery, the watcher, the reminder timer and the finish hook. Answers the stop function. */
export function startAgentMessages(globalStorage: string, windowId: string, log: (text: string) => void = () => undefined): () => void {
    const store = new AgentExchangeStore(path.join(globalStorage, 'collab'));
    const delivery = new AgentMessageDelivery(livePorts(store, windowId));
    live = { store, delivery, windowId };
    autoSync = new DependencyAutoSync(liveAutoSyncPorts(delivery, log));
    const deliver = (): void => {
        void delivery.deliverPending().then((ids) => { if (ids.length) { log(`Agent messages: delivered ${ids.join(', ')}`); } })
            .catch((err) => log(`Agent messages: delivery failed: ${err instanceof Error ? err.message : String(err)}`));
    };
    const stopWatch = watchAgentExchanges(store, (what) => { if (what.exchanges) { deliver(); } });
    const timer = setInterval(() => {
        void delivery.reminderTick().then((r) => { for (const x of r) { log(`Agent messages: reminder for ${x.run} (${x.action}): ${x.exchanges.join(', ')}`); } })
            .catch((err) => log(`Agent messages: reminder failed: ${err instanceof Error ? err.message : String(err)}`));
    }, REMINDER_TICK_MS);
    const stopFinished = queue()?.onItemFinished((item, outcome) => {
        if (!item.agentMessage) { return; }
        try { delivery.itemFinished(item.run ?? 'default', item.agentMessage, outcome.kind); } catch (err) {
            log(`Agent messages: ${item.id} finished, the exchange not updated: ${err instanceof Error ? err.message : String(err)}`);
        }
    });
    // The queue's two release-event hooks: a stage's lane digest, the inbox intake.
    setReleaseEventHooks({
        stageDigest: (item, text) => {
            const folder = digestFolder();
            return folder && item.run ? withDigestBlock(text, takeDigest(folder, windowQuest() || 'default', item.run)) : text;
        },
        inboxIntake: async (run, body, meta) => { await delivery.placeEvent(run, body, meta); return true; },
    });
    deliver();
    return () => { stopWatch(); clearInterval(timer); stopFinished?.(); void delivery.flushEvents(); setReleaseEventHooks({}); autoSync?.dispose(); autoSync = undefined; live = undefined; };
}
