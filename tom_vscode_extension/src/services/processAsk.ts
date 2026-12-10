/**
 * The automatic ask of a queued process (collab_execution 05_cex4): when a process item reaches what only the user
 * can do — a decision `decidedBy: user`, a decision at its loop cap or without a rule, a user-action step — the
 * extension asks itself, with no agent turn: a `tomAi_askUser` ask opened for the item (the "Waiting for you" panel,
 * Telegram, the Q&A editor and USER NOTIFICATIONS of every window show it, and any of them answers it), the
 * decision's options as its choices. The lane waits as for any open ask: the item stays held (`ask-user`).
 *
 * - **Human-only:** no prompts beside Send answers (no hand-over, DP-1201) and nothing preselected or prefilled: the
 *   user's words are the user's (DP-1202).
 * - **The record kind `process-ask`:** the ask is recorded on the item (`openAsk`, YAML `open-ask`) and opened again
 *   after a reload by the window that owns it, or by any window when its window is gone.
 * - **The answer:** a click on an option takes it (`decideProcessItem`, moved by `user`); an answer without an option
 *   asks again.
 *
 * vscode-free and pure: the queue manager runs the ask through the runner the extension registers.
 */

import { readSingleAnswer, type AskChoice } from '../utils/askChoices';
import type { ProcessDecisionOption } from './queuedProcessService';

/** The open-ask record kind of a process item's automatic ask. */
export const PROCESS_ASK_TOOL = 'process-ask';

/** The decision put to the user. */
export interface ProcessAskDecision {
    message: string;
    detail?: string;
    options: readonly ProcessDecisionOption[];
}

/** The tomAi_askUser input of the ask: one question, an `answer` choice per option. */
export interface ProcessAskInput {
    title: string;
    questions: string[];
    choices: AskChoice[];
}

/** The choice id of option `index`. */
const choiceId = (index: number): string => `option-${index + 1}`;

/** The ask for process item `item` (its process and todo) and `decision`. */
export function processAskInput(item: { id: string; process: { id: string; todo: string } }, decision: ProcessAskDecision): ProcessAskInput {
    const detail = decision.detail?.trim() ? `\n\n${decision.detail.trim()}` : '';
    return {
        title: `Queued process ${item.process.id} on ${item.process.todo} (item ${item.id}) waits for you`,
        questions: [`${decision.message}${detail}`],
        choices: decision.options.map((o, i) => ({ id: choiceId(i), label: o.label, kind: 'answer' as const, question: 1 })),
    };
}

/** The decision an answer takes: the option clicked or chosen (its label, `confirm` for a user step); undefined: none. */
export function processAskChoice(input: Pick<ProcessAskInput, 'choices'>, decision: Pick<ProcessAskDecision, 'options'>, answer: string): string | undefined {
    const id = readSingleAnswer(answer).choiceId;
    const index = input.choices.findIndex((c) => c.id === id);
    const option = index >= 0 ? decision.options[index] : undefined;
    if (!option) { return undefined; }
    return option.kind === 'confirm' ? 'confirm' : option.label;
}
