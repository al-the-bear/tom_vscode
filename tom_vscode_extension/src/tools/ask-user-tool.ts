/**
 * `tomAi_askUser` — pause the prompt queue and ask the user up to 15 questions.
 *
 * Unlike a normal tool, this one **blocks**: the executor returns a Promise
 * that does not resolve until the user answers — from the VS Code webview OR
 * from Telegram — or a timeout fires. Because the Anthropic round loop `await`s
 * the tool result, that pending Promise *is* the queue pause; no separate pause
 * machinery is needed (see {@link AskUserRegistry}). This holds for a prompt
 * running in the prompt queue exactly as it does for an interactive one.
 *
 * ## Waiting is open-ended by default
 *
 * By default there is **no** timeout: the ask waits until the user answers,
 * however long that takes. A deadline exists only when somebody asks for one —
 * the model per call (`timeoutMinutes`) or the user as a standing ceiling
 * (`maxWaitMinutes`); see {@link resolveAskTimeoutMs} for how the two combine.
 *
 * ## Symmetric, verbatim answer
 *
 * The questions are numbered (1..n) for display only. Both channels collect a
 * single free-form blob — the VS Code textarea text or the Telegram message —
 * and that blob is handed back to the model **verbatim** as the tool reply (no
 * per-question assembly). The user structures their own answer against the
 * numbering. On timeout the reply is the configured `fallbackPrompt` instead.
 *
 * ## vscode-free impl
 *
 * The impl takes a narrow {@link AskUserDeps} (config + registry + the two UI
 * callbacks) so it is unit-testable without the editor. The live bridge
 * (`askUser-handler.ts`) wires the webview + Telegram into the callbacks and
 * installs the real `execute`.
 */

import { SharedToolDefinition } from './shared-tool-registry';
import { toolPort } from './toolPorts';
import { recordingAsk } from '../services/openAskRecord';
import { AskUserRegistry, PendingAsk, AskAnswerSource } from '../services/askUserRegistry';
import { ChatQuestionsConfig } from '../services/chatQuestionsConfig';
import { resolveAskTimeoutMs } from '../utils/askTimeout';
import type { QuestionAskedEntry, QuestionLogEntry } from '../utils/questionsLogFormat';
import {
    ASK_CHOICE_KINDS, MAX_ASK_CHOICES, choiceAnswer, composeChoiceAnswers, questionText, resolveMoveTarget, validateChoices,
    type AskChoice, type ChoiceContext, type QuestionAnswer, type StartOutcome, type MoveOutcome,
} from '../utils/askChoices';
import { EMPTY_PROCESS_STATE, type ProcessChange } from '../utils/processDefinition';
import { ENTRY_ACTIONS_SCHEMA, parseEntryActions } from '../utils/entryActions';
import { MAX_ASK_PROMPTS, answerWithPrompt, askMoreDetailsAnswer, checkAskPrompts, type AskPrompt } from '../utils/askPrompts';

/** Hard cap on the number of questions a single ask may carry. */
export const MAX_ASK_USER_QUESTIONS = 15;

// ===========================================================================
// Narrow dep
// ===========================================================================

/** The seam between the pure impl and the live vscode/Telegram bridge. */
export interface AskUserDeps {
    /** The pending-ask registry (singleton in production, fake in tests). */
    registry: AskUserRegistry;
    /** Effective Chat questions config for the current quest/host. */
    loadConfig(): ChatQuestionsConfig;
    /** Surface the ask (open the webview + send the Telegram notification). */
    onOpen(pending: PendingAsk): void;
    /** Dismiss the ask UI once any channel (or the timeout) resolves it. */
    onResolve(pending: PendingAsk, source: AskAnswerSource, answer: string): void;
    /**
     * Append the resolved exchange to the quest's Q&A journal (the answer of
     * the question {@link logAsked} wrote). Optional so tests and any
     * non-journalling caller can leave it off; failures are swallowed — the
     * journal is a record, never a reason to lose an answer.
     */
    log?(entry: QuestionLogEntry): void;
    /** Append the question to the quest's Q&A journal as it is asked. */
    logAsked?(entry: QuestionAskedEntry): void;
    /** Clock seam for the journal's `answeredAt`. Defaults to `Date.now`. */
    now?(): number;
    /** The quest's process and where it is — what move, branch and subprocess choices are checked against. */
    processContext?(): ChoiceContext;
    /** Make a move of the quest's process (a clicked move choice), as the PROCESS view makes one. */
    moveTo?(change: ProcessChange): MoveOutcome;
    /**
     * Start a clicked branch / subprocess, as the PROCESS view starts one
     * (nestedProcessCommands.startFromChoice: the follow-up asked, the lists
     * checked again, the depth confirmation, the inputs).
     */
    startNested?(kind: 'branch' | 'subprocess', process: string): Promise<StartOutcome>;
    /** The session the asking turn runs in (where a clicked prompt is queued). */
    session?(): string | undefined;
    /**
     * Queue a clicked prompt of `pending` to run after its turn: in `target` — the run and session the user picked where
     * he clicked (needattn2) — else in its run and session. `where` names where it went when that is not the turn's own.
     */
    queuePrompt?(pending: PendingAsk, prompt: AskPrompt, target?: { run: string; session?: string; newSession?: boolean }): Promise<{ ok: true; where?: string } | { ok: false; error: string }>;
    /** The body of the template `ask-more-details` in the store; undefined: the built-in one. */
    moreDetailsTemplate?(): string | undefined;
}

// ===========================================================================
// Impl
// ===========================================================================

export interface AskUserInput {
    /** 1–15 questions, put to the user in order. */
    questions: string[];
    /** Optional context line shown above the questions. */
    title?: string;
    /**
     * Optional deadline for *this* ask, in minutes. Omitted means wait
     * indefinitely; the user's configured ceiling still caps it.
     */
    timeoutMinutes?: number;
    /** Buttons in the questions (utils/askChoices.ts). */
    choices?: AskChoice[];
    /** Prompts beside Send answers: answer and queue the prompt after the turn (utils/askPrompts.ts). */
    prompts?: Array<{ label?: string; text?: string }>;
    /** Buttons on the question in the Q&A editor (qaactions1, utils/entryActions.ts); an `answer` one answers with its label. */
    actions?: unknown[];
}

/**
 * Open an ask and resolve to the user's verbatim answer (or the timeout
 * fallback prompt). Returns a short error string when the input is invalid or
 * an ask is already pending — never throws.
 */
export async function askUserImpl(deps: AskUserDeps, input: AskUserInput): Promise<string> {
    const questions = Array.isArray(input.questions)
        ? input.questions.map((q) => String(q ?? '').trim()).filter((q) => q.length > 0)
        : [];
    if (questions.length === 0) {
        return 'askUser error: `questions` must contain at least one non-empty question.';
    }
    if (questions.length > MAX_ASK_USER_QUESTIONS) {
        return `askUser error: too many questions (${questions.length}); the maximum is ${MAX_ASK_USER_QUESTIONS}.`;
    }

    const checked = validateChoices(input.choices, questions, () => deps.processContext?.() ?? { def: null, state: { ...EMPTY_PROCESS_STATE } });
    if (!checked.ok) {
        return `askUser error: ${checked.error}. Nothing was asked.`;
    }
    const prompts = checkAskPrompts(input.prompts);
    if (!prompts.ok) {
        return `askUser error: ${prompts.error}. Nothing was asked.`;
    }
    const actions = parseEntryActions(input.actions);
    if ('error' in actions) {
        return `askUser error: actions: ${actions.error}. Nothing was asked.`;
    }
    let session: string | undefined;
    try { session = deps.session?.(); } catch { session = undefined; }

    const cfg = deps.loadConfig();
    const timeoutMs = resolveAskTimeoutMs(cfg.maxWaitMinutes, input.timeoutMinutes);
    const title = input.title?.trim() ? input.title.trim() : undefined;
    const now = deps.now ?? (() => Date.now());

    try {
        return await deps.registry.begin({
            questions,
            title,
            choices: checked.choices,
            prompts: prompts.prompts,
            ...(actions.actions.length ? { actions: actions.actions } : {}),
            ...(session ? { session } : {}),
            timeoutMs,
            fallbackPrompt: cfg.fallbackPrompt,
            onOpen: (pending) => {
                journalAsked(deps, 'tomAi_askUser', pending);
                deps.onOpen(pending);
            },
            onResolve: (pending, source, answer) => {
                journal(deps, now, 'tomAi_askUser', pending, source, answer);
                deps.onResolve(pending, source, answer);
            },
        });
    } catch (e) {
        return `askUser error: ${(e as Error).message}`;
    }
}

/**
 * The answer for a click on choice `choiceId` of `pending`, after doing what
 * the click does: a move is made here, by the extension (its target resolved
 * again against where the process is now). Undefined for an unknown choice.
 */
export function choiceClickAnswer(
    deps: Pick<AskUserDeps, 'processContext' | 'moveTo'>,
    pending: PendingAsk,
    choiceId: string,
): string | undefined {
    const choice = pending.choices.find((c) => c.id === choiceId);
    if (!choice) { return undefined; }
    if (choice.kind !== 'move') { return choiceAnswer(choice); }
    const ctx = deps.processContext?.();
    if (!ctx?.def || !ctx.state.process || !deps.moveTo) {
        return choiceAnswer(choice, { ok: false, error: 'the quest has no process set any more' });
    }
    const change = resolveMoveTarget(ctx.def, ctx.state, choice.target ?? '');
    if (typeof change === 'string') { return choiceAnswer(choice, { ok: false, error: change }); }
    return choiceAnswer(choice, deps.moveTo(change));
}

/**
 * The answer for a click on any choice: a branch or subprocess starts its
 * process (asynchronously: the user is asked for the follow-up and, deep in
 * the stack, to confirm), everything else as {@link choiceClickAnswer}.
 */
export async function choiceClickAnswerAsync(
    deps: Pick<AskUserDeps, 'processContext' | 'moveTo' | 'startNested'>,
    pending: PendingAsk,
    choiceId: string,
): Promise<string | undefined> {
    const choice = pending.choices.find((c) => c.id === choiceId);
    if (!choice) { return undefined; }
    if (choice.kind !== 'branch' && choice.kind !== 'subprocess') { return choiceClickAnswer(deps, pending, choiceId); }
    if (!deps.startNested) { return choiceAnswer(choice); }
    return choiceAnswer(choice, undefined, await deps.startNested(choice.kind, choice.target ?? ''));
}

/**
 * The answer a message of an ask's view gives `pending` — the user-input
 * panel, the queue item's ask panel and the stand-in of another window's ask
 * all post the same messages:
 *
 * - `submit` `{text}`: the text; `answers` `{answers, text}`: Send answers —
 *   every question's answer choice and words; either with `promptIndex`: one of
 *   the ask's prompts, queued after the turn ({@link AskUserDeps.queuePrompt}) —
 *   in `promptTarget` (`{quest?, run, session?, newSession?}`, picked where the user
 *   clicked), else in the ask's run and session — and named in the answer;
 * - `moreDetails` `{answers?, text}`: the template `ask-more-details` filled
 *   with the questions and the user's words — the agent explains and asks again;
 * - `choice` `{choiceId}`: a choice button that acts on its click.
 *
 * Undefined for a message that is no answer.
 */
export async function panelAnswer(
    deps: Pick<AskUserDeps, 'processContext' | 'moveTo' | 'startNested' | 'queuePrompt' | 'moreDetailsTemplate'>,
    pending: PendingAsk,
    msg: Record<string, unknown>,
): Promise<string | undefined> {
    const text = typeof msg.text === 'string' ? msg.text : '';
    const answers = Array.isArray(msg.answers) ? (msg.answers as QuestionAnswer[]) : undefined;
    const words = (): string => (answers && answers.some((a) => a.choiceId || a.text?.trim())
        ? composeChoiceAnswers(pending.questions, pending.choices, answers, text)
        : text);
    if (msg.type === 'moreDetails') {
        let body: string | undefined;
        try { body = deps.moreDetailsTemplate?.(); } catch { body = undefined; }
        return askMoreDetailsAnswer(pending, words(), body);
    }
    if (msg.type === 'submit' || msg.type === 'answers') {
        const answer = msg.type === 'answers' ? composeChoiceAnswers(pending.questions, pending.choices, answers ?? [], text) : text;
        const prompt = typeof msg.promptIndex === 'number' ? pending.prompts?.[msg.promptIndex] : undefined;
        if (!prompt) { return answer; }
        let queued: { ok: true; where?: string } | { ok: false; error: string };
        const t = msg.promptTarget as Record<string, unknown> | undefined;
        const target = t && typeof t === 'object' && typeof t.run === 'string' && t.run
            ? {
                ...(typeof t.quest === 'string' && t.quest ? { quest: t.quest } : {}),
                run: t.run,
                ...(typeof t.session === 'string' && t.session ? { session: t.session } : {}),
                ...(t.newSession === true ? { newSession: true } : {}),
            }
            : undefined;
        try {
            queued = deps.queuePrompt ? await deps.queuePrompt(pending, prompt, target) : { ok: false, error: 'this view cannot queue prompts' };
        } catch (e) {
            queued = { ok: false, error: (e as Error).message };
        }
        return answerWithPrompt(answer, prompt, queued);
    }
    if (msg.type === 'choice') {
        return (await choiceClickAnswerAsync(deps, pending, String(msg.choiceId ?? ''))) ?? `Unknown choice "${String(msg.choiceId ?? '')}".`;
    }
    return undefined;
}

/** The questions of `pending` as the journal records them, choices at their markers; and every choice offered. */
function journalQuestions(pending: PendingAsk): { questions: string[]; choices: string[] } {
    const choices = pending.choices ?? [];
    return {
        questions: pending.questions.map((q) => questionText(q, choices)),
        choices: choices.map((c) => c.label),
    };
}

/** Append the question of `pending` to the Q&A journal as it is asked, best-effort. */
export function journalAsked(deps: Pick<AskUserDeps, 'logAsked'>, tool: string, pending: PendingAsk): void {
    if (!deps.logAsked) { return; }
    try {
        deps.logAsked({
            tool,
            requestId: pending.requestId,
            title: pending.title,
            ...journalQuestions(pending),
            askedAt: pending.createdAt,
            run: pending.run,
            ...(pending.queueItemId ? { queueItemId: pending.queueItemId } : {}),
        });
    } catch {
        // Diagnostics only — never cost the user the ask.
    }
}

/**
 * Append one resolved exchange to the Q&A journal, best-effort: the answer of
 * the question {@link journalAsked} wrote (same `requestId`).
 *
 * Shared by both ask tools. It runs *before* the UI callback so a journal that
 * throws cannot be mistaken for a UI failure, and it swallows everything: the
 * journal is a record of what happened, not a participant in it.
 */
export function journal(
    deps: Pick<AskUserDeps, 'log'>,
    now: () => number,
    tool: string,
    pending: PendingAsk,
    source: AskAnswerSource,
    answer: string,
): void {
    if (!deps.log) { return; }
    try {
        deps.log({
            tool,
            title: pending.title,
            ...journalQuestions(pending),
            answer,
            source,
            askedAt: pending.createdAt,
            answeredAt: now(),
            requestId: pending.requestId,
            run: pending.run,
            ...(pending.queueItemId ? { queueItemId: pending.queueItemId } : {}),
        });
    } catch {
        // Diagnostics only — never cost the user their answer.
    }
}

// ===========================================================================
// Tool def (placeholder execute — the live bridge installs the real one)
// ===========================================================================

export const ASK_USER_DESCRIPTION =
    'THE way to ask the user something and get an answer — a question written in your reply reaches nobody and stalls the run. `questions`: 1–15 strings, shown numbered; his free-form reply comes back verbatim. BLOCKING (VS Code panel or Telegram), by default it waits indefinitely: set `timeoutMinutes` only with a sensible default (a timeout answers the configured fallback). One open ask per process run; logged to the Q&A journal. ' +
    '`choices`: buttons `{id, label, kind, target?, question?, selected?, edit?}` at a `{{choice:<id>}}` marker in a question, else under question `question` (default the last). `answer`: selected, one per question (`selected: true` preselects it; `edit`: text put into its field to edit); Send answers answers once, each question with its choice and words. `move`: moves the quest\'s process to `target` (`step`, `phase/step`, `phase/step/substep`) on the click; do not move it yourself. `branch` / `subprocess`: an entry of the step\'s `branches:` / `subprocesses:`, started on the click. ' +
    '`prompts` `[{label, text}]`: buttons beside Send answers that answer as it does and queue the prompt after your turn (do not do its work). Give me more details answers with a request to explain and ask again. Anything else is refused.';

export const ASK_USER_TOOL: SharedToolDefinition<AskUserInput> = {
    name: 'tomAi_askUser',
    displayName: 'Ask User',
    description: ASK_USER_DESCRIPTION,
    tags: ['user', 'interactive', 'telegram', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['questions'],
        properties: {
            questions: {
                type: 'array',
                description: `1–${MAX_ASK_USER_QUESTIONS} questions to put to the user, in order.`,
                minItems: 1,
                maxItems: MAX_ASK_USER_QUESTIONS,
                items: { type: 'string' },
            },
            title: { type: 'string', description: 'Optional context line shown above the questions.' },
            timeoutMinutes: {
                type: 'number',
                description:
                    'Optional. Give up waiting after this many minutes and receive the fallback ' +
                    'prompt instead. Omit it to wait indefinitely for the user (the default). ' +
                    "The user's configured maximum wait still caps this value.",
            },
            choices: {
                type: 'array',
                description: `Optional buttons (at most ${MAX_ASK_CHOICES}), at a \`{{choice:<id>}}\` marker or under their question.`,
                maxItems: MAX_ASK_CHOICES,
                items: {
                    type: 'object',
                    required: ['id', 'label', 'kind'],
                    properties: {
                        id: { type: 'string', description: 'Letters, digits, "_", "-"; what the marker names.' },
                        label: { type: 'string', description: 'The button text.' },
                        kind: { type: 'string', enum: [...ASK_CHOICE_KINDS] },
                        target: { type: 'string', description: 'answer: the text answered (default the label); move: `step`, `phase/step` or `phase/step/substep` of the current process; branch / subprocess: an entry of the step\'s list.' },
                        question: { type: 'number', description: 'The question (1-based) a choice without a marker goes under; default the last.' },
                        selected: { type: 'boolean', description: 'answer only: selected when the panel opens (the recommended answer); at most one per question.' },
                        edit: { type: 'string', description: 'answer only: text put into the question\'s input when the choice is selected, to be edited in place and sent as its words.' },
                    },
                },
            },
            prompts: {
                type: 'array',
                description: `Optional prompts (at most ${MAX_ASK_PROMPTS}) beside Send answers: a click answers as Send answers does and queues \`text\` to run after your turn, in the run and session the user picks (yours preselected). \`label\` defaults to the text's first line.`,
                maxItems: MAX_ASK_PROMPTS,
                items: { type: 'object', required: ['text'], properties: { label: { type: 'string' }, text: { type: 'string' } } },
            },
            actions: ENTRY_ACTIONS_SCHEMA,
        },
    },
    execute: async () => 'askUser error: execute() must be installed by the live bridge (askUser-handler.ts).',
};

/**
 * The live `tomAi_askUser` tool with its blocking executor wired in: the ask
 * panel, Telegram and the journal are the handlers' (the tool port
 * `askUserDeps`, registered by handlers/askUser-handler.ts). Recorded on the
 * queue item while open, so a reload restores it (vscimpb166,
 * services/openAskRecord.ts).
 */
export const ASK_USER_LIVE_TOOL: SharedToolDefinition<AskUserInput> = {
    ...ASK_USER_TOOL,
    execute: (input) => recordingAsk('tomAi_askUser', input, () => askUserImpl(toolPort('askUserDeps'), input)),
};
