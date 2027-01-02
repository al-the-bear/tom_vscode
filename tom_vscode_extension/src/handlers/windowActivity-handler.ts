/**
 * What this window writes about itself into its state file, with every
 * heartbeat and when it changes (tomAi_getQuestWindowStatus reads it): the
 * host, the role, the quest's process position, the ANTHROPIC panel's profile
 * and session, the queue summary (src/utils/windowActivity.ts), the todos its
 * unfinished queue items name (src/utils/crossQuestTodos.ts, xqref1), and every
 * process run of the quest with its state and subject (src/utils/runActivity.ts).
 *
 * Every part is read best-effort: a store that is not initialised (yet) is
 * left out rather than failing the heartbeat.
 */

import { isRunHidden } from '../utils/processRuns';
import * as os from 'os';
import * as vscode from 'vscode';

import { ACTIVE_ANTHROPIC_PROFILE_KEY } from '../tools/scripting-tools-bridge';
import { WsPaths } from '../utils/workspacePaths';
import type { WindowActivity } from '../utils/questWindowStatus';
import { summarizeQueue } from '../utils/windowActivity';
import { queueCoverageOf, type CoverageSourceItem } from '../utils/crossQuestTodos';
import { runActivityEntries, type RunActivityExtras, type RunActivityItem } from '../utils/runActivity';
import { silenceBanner } from '../services/workspaceSilence';
import { ownInteractions, userInteractions } from '../services/userInteractions';
import { attentionRunWaits, watchAttentionFolders } from '../services/attentionNotices';
import { listWaitingAttentionItems } from '../services/attentionStore';
import { chatSessionFor } from './sessionPicker';

/** The panel's session key when none is chosen (anthropic-handler.ts ANTHROPIC_CHAT_SESSION_KEY). */
const PANEL_DEFAULT_SESSION = 'chat';

export function collectWindowActivity(context: vscode.ExtensionContext): WindowActivity {
    const activity: WindowActivity = { host: os.hostname() };
    const quest = WsPaths.getWorkspaceQuestId() || '';
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { ChatVariablesStore } = require('../managers/chatVariablesStore') as typeof import('../managers/chatVariablesStore');
        const role = ChatVariablesStore.instance.role;
        if (role) { activity.role = role; }
    } catch { /* not initialised */ }
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { ProcessStateStore } = require('../managers/processStateStore') as typeof import('../managers/processStateStore');
        const state = ProcessStateStore.instance?.state;
        activity.process = state?.process ? {
            process: state.process,
            ...(state.phase ? { phase: state.phase, phaseIteration: state.phaseIteration } : {}),
            ...(state.step ? { step: state.step, stepIteration: state.stepIteration } : {}),
            ...(state.substep ? { substep: state.substep, substepIteration: state.substepIteration } : {}),
            ...(state.decision ? { decision: true } : {}),
            ...(state.completed ? { completed: true } : {}),
        } : null;
    } catch { /* not initialised */ }
    try {
        const profileId = context.workspaceState.get<string>(ACTIVE_ANTHROPIC_PROFILE_KEY, '');
        activity.panel = {
            ...(profileId ? { profileId } : {}),
            session: chatSessionFor(context.workspaceState, quest, PANEL_DEFAULT_SESSION),
        };
    } catch { /* no workspace state */ }
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { PromptQueueManager } = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager');
        const qm = PromptQueueManager.instance;
        activity.queue = summarizeQueue({
            items: qm.items,
            // The queue settings are per run: the window's run's, and which runs are paused.
            run: qm.windowRun,
            autoSend: qm.autoSendEnabled,
            pausedRuns: qm.heldRuns,
            defaultTransport: qm.defaultTransport,
            defaultProfileId: qm.defaultAnthropicProfileId,
            defaultSession: qm.defaultAgentSdkSession,
        });
        // The todos its unfinished items name (xqref1): what the other quests' windows mark as queued here.
        // Always written, an empty list too: the state file merges the activity over the one before.
        activity.queueTodos = queueCoverageOf(qm.items as unknown as readonly CoverageSourceItem[], quest);
    } catch { /* the queue is not initialised */ }
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { ProcessStateStore } = require('../managers/processStateStore') as typeof import('../managers/processStateStore');
        // The Runs list's runs: Tom Deploy's lanes and processes are the DEPLOY AND PUBLISH view's (dpvsx1).
        const runs = ProcessStateStore.instance?.shownRuns() ?? [];
        let items: readonly RunActivityItem[] = [];
        let pausedRuns: readonly string[] = [];
        let extras: RunActivityExtras = {};
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { PromptQueueManager } = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager');
            items = PromptQueueManager.instance.items as unknown as readonly RunActivityItem[];
            pausedRuns = PromptQueueManager.instance.heldRuns;
            // Who paused or interrupted a run by a control item, and the silence (vscimpb187).
            const silence = PromptQueueManager.instance.silence;
            const queue = PromptQueueManager.instance;
            extras = {
                notes: queue.controlNotes, ...(silence ? { silenced: silenceBanner(silence) } : {}),
                // A lane's process item: where its process stands (04_cex5).
                processPosition: (item) => queue.processPositionOf(item as never),
                // The run card's collaboration part (07_cex3): its groups, role, open exchanges, current todo, leases.
                agentCard: (run) => {
                    // eslint-disable-next-line @typescript-eslint/no-require-imports
                    const card = (require('../tools/agentCollabLive') as typeof import('../tools/agentCollabLive')).runAgentCard(run);
                    if (!card) { return undefined; }
                    const lane = queue.items.filter((i) => (i.run ?? 'default') === run && i.status === 'sending');
                    const todo = lane.map((i) => i.leaseWork?.currentTodo ?? i.repeatTodoId ?? i.process?.todo).find((t) => !!t);
                    const leases = lane.reduce((n, i) => n + (i.leaseWork?.held ?? []).reduce((m, h) => m + h.resources.length, 0), 0);
                    return { ...card, ...(todo ? { currentTodo: todo } : {}), ...(leases ? { leasesHeld: leases } : {}) };
                },
            };
        } catch { /* the queue is not initialised: every run idle */ }
        // Hidden runs (02_cex1): the run's queue settings, else the standard runs' default; a release lane never.
        let hiddenOf: (run: string) => boolean = (run) => isRunHidden(run, undefined);
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { PromptQueueManager } = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager');
            hiddenOf = (run) => isRunHidden(run, PromptQueueManager.instance.runQueueSettings(run).hidden);
        } catch { /* the queue is not initialised: the defaults */ }
        if (runs.length) {
            // A waiting Needs-attention item that names this quest and one of its runs makes that run wait for the user (needattn4).
            let attentionWaits: Array<{ run: string; title: string }> = [];
            try { attentionWaits = attentionRunWaits(listWaitingAttentionItems(), WsPaths.getWorkspaceQuestId(), runs.map((r) => r.run)); } catch { attentionWaits = []; }
            activity.runs = runActivityEntries(runs.map((r) => ({ ...r, hidden: hiddenOf(r.run) })), items, [...ownInteractions(userInteractions.list()), ...attentionWaits], pausedRuns, extras);
        }
    } catch { /* the process store is not initialised */ }
    return activity;
}

// ---------------------------------------------------------------------------
// Written on change, not only with the 30 s heartbeat
// ---------------------------------------------------------------------------

/** How soon after a change the state file is rewritten (a burst of queue changes writes once). */
const CHANGE_DEBOUNCE_MS = 1_000;

let writeNow: (() => void | Promise<void>) | undefined;

/** The heartbeat's write (extension.ts), run again when something it reports changes. */
export function setWindowActivityBeat(beat: () => void | Promise<void>): void {
    writeNow = beat;
}

/** Write the window state now, not after the debounce: a lane another window created here is seen at once (lanevis1). */
export async function writeWindowActivityNow(): Promise<void> {
    await writeNow?.();
}

/**
 * Rewrite the window state soon after the role or another chat variable, the
 * process position, the queue or the ANTHROPIC panel's profile changes.
 * Called once the stores are initialised.
 */
export function watchWindowActivity(context: vscode.ExtensionContext): void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = (): void => {
        if (timer) { clearTimeout(timer); }
        timer = setTimeout(() => { timer = undefined; void writeNow?.(); }, CHANGE_DEBOUNCE_MS);
    };
    context.subscriptions.push({ dispose: () => { if (timer) { clearTimeout(timer); } } });
    const subscribe = (event: vscode.Event<unknown> | undefined): void => {
        if (event) { context.subscriptions.push(event(() => soon())); }
    };
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { ChatVariablesStore } = require('../managers/chatVariablesStore') as typeof import('../managers/chatVariablesStore');
        subscribe(ChatVariablesStore.instance.onDidChange as vscode.Event<unknown>);
    } catch { /* not initialised */ }
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { ProcessStateStore } = require('../managers/processStateStore') as typeof import('../managers/processStateStore');
        subscribe(ProcessStateStore.instance?.onDidChange as vscode.Event<unknown> | undefined);
    } catch { /* not initialised */ }
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { PromptQueueManager } = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager');
        // Through whenReady: this may run before the queue manager starts.
        void PromptQueueManager.whenReady().then((qm) => subscribe(qm.onDidChange as vscode.Event<unknown>));
    } catch { /* no queue module */ }
    // An ask, approval, plan or picker opened or settled changes a run's state (RUNS).
    const unsubscribe = userInteractions.onChange(() => soon());
    context.subscriptions.push({ dispose: unsubscribe });
    // A waiting Needs-attention item posted, answered or closed (by any program) changes a run's state too (needattn4).
    context.subscriptions.push(watchAttentionFolders(() => soon()));
}
