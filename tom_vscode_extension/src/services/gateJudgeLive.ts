/**
 * The judge's live parts (collab_execution 03_cex6; the rules: services/gateJudge.ts).
 *
 * - {@link startGateJudge}: the queue's judge hook — when a Proceed run's process-move marker would move and the
 *   position it was queued at is an agent-decided gate, a judge item is queued into that run before the marker
 *   (role quality_assurance, the per-prompt session `judge@<run>` based on `default@quest-keeper`, the Judge the gate
 *   Assist prompt); once per marker. A judge item that finishes lets its marker act at once: decided, the marker is
 *   gone already; failed or undecided, it moves and the decision is the user's.
 * - {@link liveDecideGateDeps}: what tomAi_decideGate needs in this window.
 */

import * as fs from 'fs';
import * as path from 'path';

import { PromptQueueManager, type QueuedPrompt } from '../managers/promptQueueManager';
import { ProcessStateStore } from '../managers/processStateStore';
import { createSession, readSession } from './agentSdkSessionStore';
import { buildAssistPrompt } from '../utils/assistPrompts';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { positionText } from '../utils/processActionPrompt';
import { WsPaths } from '../utils/workspacePaths';
import { isInside } from '../utils/pathCompare';
import { currentQueueItemId } from './userWaits';
import { appendProcessDecision } from './questionsAndAnswers';
import { emitNotifications } from './notificationLog';
import { userNotifiedDraft } from './userNotificationEmitter';
import { gateDecisionOptionLabels, gateDecisionUnavailableNow, inRun, runGateDecision } from './processActionService';
import { gateChecklist, judgeSessionName, judgedGate, JUDGE_ROLE, JUDGE_SESSION_BASE, type DecideGateDeps } from './gateJudge';

/** Make sure the judge's session of `run` exists: per prompt, based on the informed session (created when missing). */
export function ensureJudgeSession(historyFolder: string, run: string): string {
    const name = judgeSessionName(run);
    if (!readSession(historyFolder, JUDGE_SESSION_BASE)) { createSession(historyFolder, JUDGE_SESSION_BASE, { mode: 'continue' }); }
    if (!readSession(historyFolder, name)) { createSession(historyFolder, name, { basedOn: JUDGE_SESSION_BASE, mode: 'per-prompt' }); }
    return name;
}

/**
 * The judge hook: queue the judge item of `marker`'s run when its position is an agent-decided gate and the marker
 * has none yet. Answers whether it queued one.
 */
export async function queueJudgeFor(marker: QueuedPrompt, historyFolder: string, log: (line: string) => void): Promise<boolean> {
    const queue = PromptQueueManager.instance;
    const position = marker.processRun;
    if (!position?.proceedId || !marker.processMove) { return false; }
    if (queue.items.some((i) => i.gateJudge?.markerId === marker.id)) { return false; }
    const store = await ProcessStateStore.ready;
    if (store.activeQuest !== position.quest) { return false; }
    const run = position.run || 'default';
    const def = inRun(store, run, () => store.currentDefinition()) ?? null;
    const gate = judgedGate(def, position.state);
    if (!gate || !def) { return false; }
    const choices = gateDecisionOptionLabels(run);
    if (!choices.length) { return false; }
    const session = ensureJudgeSession(historyFolder, run);
    const text = buildAssistPrompt(loadSendToChatConfig()?.assistPrompts, 'gateJudge', {
        process: def.id,
        run,
        step: positionText(def, position.state),
        checklist: gateChecklist(gate),
        choices: choices.map((c) => `- ${c}`).join('\n'),
        resultsFile: 'the result document the gate\'s prompt names (e.g. gates/G<n>.md)',
    });
    const item = await queue.enqueue({
        originalText: text,
        run,
        runIsExplicit: true,
        session,
        role: JUDGE_ROLE,
        processRun: position,
        gateJudge: { markerId: marker.id },
        initialStatus: 'pending',
        automatic: true,
    });
    log(`Judge: ${item.id} queued for the gate ${gate.id} of ${def.id} (run ${run}, marker ${marker.id})`);
    return true;
}

/**
 * The judge of a process item's agent-decided gate or decision (04_cex4): an item in the process item's lane (role
 * quality_assurance, the per-prompt session `judge@<run>`) that decides with tomAi_setProcessState {todoId, decide};
 * the queue makes it the step's child, so it runs before the process item goes on. Answers its id.
 */
export async function queueProcessItemJudge(item: QueuedPrompt, position: string, choices: readonly string[], historyFolder: string, log: (line: string) => void, question?: string): Promise<string | undefined> {
    if (!item.process || !choices.length) { return undefined; }
    const run = item.run || 'default';
    const session = ensureJudgeSession(historyFolder, run);
    // The deputy's question (07_cex4: the Assist prompt of its kind), else the judge's own text.
    const text = question ?? [
        `**Judge** — the process item ${item.id} runs the process ${item.process.id} on the todo ${item.process.todo} and waits at ${position} for a decision.`,
        '',
        'Judge it as quality assurance, from what the process\'s prompts produced (the todo, its documents and result files). Decide with tomAi_setProcessState '
            + `{todoId: "${item.process.todo}", decide: "<one of the choices>"} — the choice's label or kind. When you cannot decide, answer why: the user decides then.`,
        '',
        'The choices:',
        ...choices.map((c) => `- ${c}`),
    ].join('\n');
    const judge = await PromptQueueManager.instance.enqueue({
        originalText: text, run, runIsExplicit: true, session, role: JUDGE_ROLE, initialStatus: 'pending', deferSend: true, automatic: true,
    });
    log(`Judge: ${judge.id} queued for the process item ${item.id} at ${position}`);
    return judge.id;
}

/**
 * Start the judge in this window: the queue's judge hook, and the marker acting at once when its judge has finished.
 * Answers the stop function.
 */
export function startGateJudge(historyFolder: string, log: (line: string) => void): () => void {
    const queue = PromptQueueManager.instance;
    const unhook = queue.setGateJudgeHook((marker) => queueJudgeFor(marker, historyFolder, log));
    const unhookProcess = queue.setProcessJudgeHook((item, position, choices, question) => queueProcessItemJudge(item, position, choices, historyFolder, log, question));
    const unlisten = queue.onItemFinished((item, outcome) => {
        if (!item.gateJudge) { return; }
        if (outcome.kind === 'error') { log(`Judge: ${item.id} failed (${outcome.message}); the decision is the user's`); }
        void queue.reachMarker(item.gateJudge.markerId).catch((err) => log(`Judge: the marker ${item.gateJudge?.markerId} could not act: ${String(err)}`));
    });
    return () => { unhook(); unhookProcess(); unlisten(); };
}

/** tomAi_decideGate's live parts: the calling queue item, the run's position, the click path, the files. */
export function liveDecideGateDeps(): DecideGateDeps {
    const queue = (): PromptQueueManager | undefined => { try { return PromptQueueManager.instance; } catch { return undefined; } };
    return {
        caller: () => {
            const id = currentQueueItemId();
            const item = id ? queue()?.items.find((i) => i.id === id) : undefined;
            return item ? { id: item.id, ...(item.run ? { run: item.run } : {}), ...(item.gateJudge ? { gateJudge: item.gateJudge } : {}) } : undefined;
        },
        position: (run) => {
            const store = ProcessStateStore.instance;
            if (!store) { return undefined; }
            return inRun(store, run, () => {
                const def = store.currentDefinition();
                return { def, state: store.state, where: def ? positionText(def, store.state) : '' };
            });
        },
        unavailable: (run) => gateDecisionUnavailableNow(run),
        options: (run) => gateDecisionOptionLabels(run),
        take: (choice, run) => runGateDecision(choice, run),
        append: (file, text) => {
            const root = WsPaths.wsRoot ?? '';
            const abs = path.isAbsolute(file) ? file : path.resolve(root, file);
            if (!root || !isInside(abs, root)) { return { ok: false, error: `outside the workspace: ${file}` }; }
            if (!fs.existsSync(abs)) { return { ok: false, error: `no file ${file}` }; }
            fs.appendFileSync(abs, text.endsWith('\n') ? text : `${text}\n`);
            return { ok: true };
        },
        journal: (entry, run) => {
            const quest = WsPaths.getWorkspaceQuestId();
            const quests = WsPaths.ai('quests');
            if (quest && quests) { appendProcessDecision(entry, { quest, questFolder: path.join(quests, quest), run }); }
        },
        notify: (title, message) => emitNotifications([userNotifiedDraft({ title, message, urgency: 'info', channel: 'vscode' })]),
        now: () => new Date(),
        processDeputyOf: (callerId) => queue()?.deputyQuestionOf(callerId),
        decideProcessItem: (item, choice, by) => queue()?.decideProcessItem(item, choice, by) ?? { ok: false, reason: 'the queue is not running' },
    };
}
