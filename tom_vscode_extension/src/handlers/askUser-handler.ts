/**
 * Live bridge for `tomAi_askUser` — wires the vscode-free tool impl
 * (`ask-user-tool.ts`) and registry (`askUserRegistry.ts`) into the editor:
 * the question in the Q&A editor in the Q&A editor (userInteractionPanel.ts,
 * one open question per process run, vscimpb81), plus a Telegram notification
 * so the user can answer from their phone. When the ask resolves by *any*
 * source (vscode submit, Telegram reply, timeout, cancel — also the cancel
 * when the prompt that asked ends, services/askOwners.ts) the registry calls
 * {@link onResolve}, which takes it out of the panel.
 */

import * as vscode from 'vscode';
import { bridgeLog } from './handler_shared';
import { debugLog } from '../utils/debugLogger';
import { userInteractions } from '../services/userInteractions';
import { initUserInteractionPanel, SHOW_PENDING_QUESTION_COMMAND, showUserInteractions } from './userInteractionPanel';
import { offerStartPausedRun } from './pausedRunOffer';
import { AskUserRegistry, PendingAsk, AskAnswerSource } from '../services/askUserRegistry';
import { appendQuestionAsked, appendQuestionLogEntry } from '../services/qaJournal';
import { readChatQuestionsConfig } from '../services/chatQuestionsConfig';
import { telegramNotifyTarget } from './telegram-config';
import { AskUserDeps, askUserImpl, panelAnswer } from '../tools/ask-user-tool';
import { NESTED_FOLLOW_UP_LABELS } from '../utils/processStack';
import { questionText, type AskChoice, type ChoiceContext, type MoveOutcome, type StartOutcome } from '../utils/askChoices';
import { EMPTY_PROCESS_STATE, type ProcessChange } from '../utils/processDefinition';
import { registerToolPorts } from '../tools/toolPorts';
import { PromptQueueManager, resolveTemplateString } from '../managers/promptQueueManager';
import { callerSession } from '../tools/session-param';
import { ASK_MORE_DETAILS_TEMPLATE_ID, type AskPrompt } from '../utils/askPrompts';
import { queuePromptInQuest, type PromptTarget } from './queueTargetPicker';

// ===========================================================================
// The question in the Q&A editor
// ===========================================================================

/** The questions shown in the Q&A editor (tests, diagnostics). */
export function openQuestionIds(): string[] {
    return userInteractions.list().filter((i) => i.kind === 'question' && !i.proxyOf).map((i) => i.id);
}

/** Whether question `requestId` is still open. */
function isOpen(requestId: string): boolean {
    return AskUserRegistry.instance.pendingById(requestId) !== undefined;
}

/**
 * The panel's answer to question `pending` (ask-user-tool.ts panelAnswer): its
 * text (Submit), its answers (Send answers), a prompt beside them (answers and
 * queues the prompt after the turn), Give me more details (the template
 * `ask-more-details`), or a choice button (a move / branch / subprocess is
 * carried out here, then it answers; one that throws still answers, with the
 * error).
 */
async function answerFromPanel(pending: PendingAsk, msg: Record<string, unknown>): Promise<void> {
    if (!isOpen(pending.requestId)) { return; }
    let answer: string | undefined;
    try {
        answer = await panelAnswer(liveAskUserDeps, pending, msg);
    } catch (err) {
        answer = `The choice could not be carried out: ${(err as Error).message}`;
    }
    // The question may have closed meanwhile (its prompt ended while the user chose a follow-up).
    if (answer === undefined || !isOpen(pending.requestId)) { return; }
    AskUserRegistry.instance.submit(pending.requestId, answer, 'vscode');
}

/**
 * Queue prompt `prompt` of ask `pending` after its turn: in `target`, the quest, run and session the user picked where
 * he clicked (needattn2, sendwhere1; no session: the run's default; another quest: its inbox), else in the asking
 * item's run and session.
 */
export async function liveQueuePrompt(pending: PendingAsk, prompt: AskPrompt, target?: PromptTarget): Promise<{ ok: true; where?: string } | { ok: false; error: string }> {
    if (target) {
        const r = await queuePromptInQuest(target.quest ?? '', target, prompt.text);
        return r.ok ? { ok: true, where: r.where } : r;
    }
    const session = askingSession(pending);
    const item = await PromptQueueManager.instance.enqueue({ originalText: prompt.text, run: pending.run, ...(session ? { session } : {}) });
    // A paused run: asked whether to start it (pausedrun1).
    void offerStartPausedRun(pending.run || 'default', item.id);
    return { ok: true };
}

/** The session ask `pending` runs in: its queue item's, else the one it was asked from; undefined: its run's default. */
function askingSession(pending: PendingAsk): string | undefined {
    let itemSession: string | undefined;
    try {
        itemSession = pending.queueItemId ? PromptQueueManager.instance.items.find((i) => i.id === pending.queueItemId)?.session : undefined;
    } catch { /* no queue in this window */ }
    return itemSession ?? pending.session;
}

/** Show question `pending` in the Q&A editor, in the Q&A editor (vscimpb81). */
function openQuestion(pending: PendingAsk): void {
    userInteractions.add({
        id: pending.requestId,
        kind: 'question',
        run: pending.run,
        ...(pending.queueItemId ? { queueItemId: pending.queueItemId } : {}),
        createdAt: pending.createdAt,
        title: pending.title ?? 'The assistant has some questions',
        data: {
            requestId: pending.requestId,
            questions: pending.questions,
            title: pending.title,
            timeoutAt: pending.timeoutAt,
            choices: pending.choices,
            layout: pending.layout,
            prompts: pending.prompts ?? [],
            // Its buttons in the Q&A editor beside the card (qaactions1).
            ...(pending.actions?.length ? { actions: pending.actions } : {}),
            // Where its prompt buttons send by default (sendwhere1): the asking item's session, in its run.
            ...(askingSession(pending) ? { session: askingSession(pending) } : {}),
        },
        respond: (msg) => { void answerFromPanel(pending, msg); },
    });
}

/** The question was answered, timed out or cancelled: it leaves the panel. */
function closeQuestion(pending: PendingAsk, source: AskAnswerSource, answer?: string): void {
    userInteractions.remove(pending.requestId, source === 'timeout' ? 'timed out' : source === 'cancel' ? `cancelled${answer ? `: ${answer}` : ''}`
        : `${source === 'telegram' ? 'answered on Telegram' : 'answered'}${answer ? `: ${answer}` : ''}`);
    debugLog(`askUser ${pending.requestId} (run ${pending.run}) settled: ${source}`, 'INFO', 'askUser');
}

/**
 * The panel's questions follow the registry, whoever asked through it: every
 * pending question is shown, every resolved one leaves.
 */
function syncQuestions(): void {
    const pending = AskUserRegistry.instance.getAllPending();
    const ids = new Set(pending.map((p) => p.requestId));
    for (const p of pending) {
        if (!userInteractions.get(p.requestId)) { openQuestion(p); }
    }
    for (const i of userInteractions.list()) {
        if (i.kind === 'question' && !i.proxyOf && !ids.has(i.id)) { userInteractions.remove(i.id); }
    }
}
AskUserRegistry.instance.onDidChange(syncQuestions);

// ===========================================================================
// Telegram notification
// ===========================================================================

/** Send the questions to the configured Telegram chat (best-effort, no-op when unconfigured). */
function sendAskTelegram(pending: PendingAsk): void {
    const tg = telegramNotifyTarget();
    if (!tg) { return; }

    const lines: string[] = [];
    lines.push('🙋 The assistant has some questions:');
    if (pending.title) { lines.push('', pending.title); }
    lines.push('');
    pending.questions.forEach((q, i) => lines.push(`${i + 1}. ${questionText(q, pending.choices)}`));
    if (pending.choices.length) {
        lines.push('', `Choices (buttons in VS Code; a move is made there on the click): ${pending.choices.map((c) => (c.selected ? `${c.label} (suggested)` : c.label)).join(' · ')}`);
    }
    // Several runs may ask at once (vscimpb81): a question of another run than `default` names it, and the
    // reply names the run when more than one question is open.
    if (pending.run !== 'default') { lines.splice(1, 0, `(run ${pending.run})`); }
    lines.push('', AskUserRegistry.instance.getAllPending().length > 1
        ? `Reply with "${pending.run}: <your answer>" — questions of several runs are open.`
        : 'Reply with your answer (you can address the questions by number).');
    const text = lines.join('\n');

    void (async () => {
        try {
            const url = `https://api.telegram.org/bot${tg.token}/sendMessage`;
            const resp = await fetch(url, {
                method: 'POST',
                // eslint-disable-next-line @typescript-eslint/naming-convention
                headers: { 'Content-Type': 'application/json' },
                // eslint-disable-next-line @typescript-eslint/naming-convention -- Telegram's field
                body: JSON.stringify({ chat_id: tg.chatId, text }),
            });
            if (!resp.ok) {
                bridgeLog(`[askUser] Telegram notify failed: HTTP ${resp.status}`, 'ERROR');
            }
        } catch (err) {
            bridgeLog(`[askUser] Telegram notify error: ${(err as Error).message}`, 'ERROR');
        }
    })();
}

// ===========================================================================
// Live deps + tool
// ===========================================================================

/** The process store, required lazily (it pulls in the manager layer). */
function processStore(): { activeQuest: string; currentRun: string; markerScope?: { todoId: string; process: string; owner?: string }; state: ChoiceContext['state']; currentDefinition(): ChoiceContext['def']; apply(change: ProcessChange, source: 'user'): { ok: boolean; error?: string; state?: ChoiceContext['state'] } } | undefined {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('../managers/processStateStore.js').ProcessStateStore.instance;
    } catch {
        return undefined;
    }
}

function liveProcessContext(): ChoiceContext {
    const store = processStore();
    return store ? { def: store.currentDefinition(), state: store.state } : { def: null, state: { ...EMPTY_PROCESS_STATE } };
}

/** A clicked move: the user's change, as the PROCESS view makes it — a running step's marker goes too. */
function liveMoveTo(change: ProcessChange): MoveOutcome {
    const store = processStore();
    if (!store) { return { ok: false, error: 'the process store is not initialised' }; }
    const result = store.apply(change, 'user');
    if (!result.ok) { return { ok: false, error: result.error }; }
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('../managers/promptQueueManager.js').PromptQueueManager.instance?.dropProcessMoveMarkers(store.activeQuest, 'state set by a choice in a question', store.currentRun, store.markerScope);
    } catch { /* no queue: nothing to drop */ }
    const def = store.currentDefinition();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { positionText } = require('../utils/processActionPrompt.js') as typeof import('../utils/processActionPrompt');
    return { ok: true, where: def && result.state ? positionText(def, result.state) : undefined };
}

/** A clicked branch / subprocess: started as the PROCESS view starts one (startFromChoice). */
async function liveStartNested(kind: 'branch' | 'subprocess', process: string): Promise<StartOutcome> {
    const store = processStore();
    if (!store) { return { ok: false, error: 'the process store is not initialised' }; }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const nested = require('../services/nestedProcessCommands.js') as typeof import('../services/nestedProcessCommands');
    const outcome = await nested.startFromChoice(store as unknown as import('../managers/processStateStore').ProcessStateStore, nested.liveNestedUi, kind, process);
    return outcome.ok
        ? { ok: true, started: outcome.started, followUp: NESTED_FOLLOW_UP_LABELS[outcome.followUp], inputs: outcome.inputs }
        : { ok: false, error: outcome.error, ...(outcome.cancelled ? { cancelled: true } : {}) };
}

const liveAskUserDeps: AskUserDeps = {
    registry: AskUserRegistry.instance,
    loadConfig: () => readChatQuestionsConfig(),
    onOpen: (pending) => {
        openQuestion(pending);
        sendAskTelegram(pending);
    },
    onResolve: (pending, source, answer) => {
        closeQuestion(pending, source, answer);
    },
    log: (entry) => appendQuestionLogEntry(entry),
    logAsked: (entry) => appendQuestionAsked(entry),
    processContext: liveProcessContext,
    moveTo: liveMoveTo,
    startNested: liveStartNested,
    session: () => callerSession(),
    queuePrompt: liveQueuePrompt,
    moreDetailsTemplate: () => resolveTemplateString(ASK_MORE_DETAILS_TEMPLATE_ID),
};

// The live tool (tools/ask-user-tool.ts ASK_USER_LIVE_TOOL) reaches these deps through its tool port.
registerToolPorts({ askUserDeps: liveAskUserDeps });

/**
 * Ask through the question panel with choices — the route of the Agent SDK's
 * intercepted AskUserQuestion when it carries `choices`. Answers what
 * tomAi_askUser answers (an `askUser error: …` when refused).
 */
export function askUserWithChoices(input: { questions: string[]; title?: string; choices: AskChoice[] }): Promise<string> {
    return askUserImpl(liveAskUserDeps, input);
}

/**
 * Show the newest pending question in the Q&A editor, in the Q&A editor.
 * Answers false, with a note to the user, when no question is pending.
 */
export function showPendingQuestion(): boolean {
    const pending = AskUserRegistry.instance.getPending();
    if (!pending) {
        void vscode.window.showInformationMessage('No question is waiting for your answer.');
        return false;
    }
    showUserInteractions({ run: pending.run, focusId: pending.requestId });
    return true;
}

export { SHOW_PENDING_QUESTION_COMMAND };

/** At activation: the Q&A editor, its commands and status-bar entry (userInteractionPanel.ts). */
export function initPendingQuestionUi(context: vscode.ExtensionContext): void {
    initUserInteractionPanel(context);
}

/**
 * Cancel any pending ask (e.g. on queue Stop / window dispose) so the awaiting
 * round does not leak. Safe to call when nothing is pending.
 */
export function cancelPendingAskUser(note?: string): void {
    AskUserRegistry.instance.cancel(note);
}
