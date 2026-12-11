/**
 * The question a deputy gets (collab_execution 07_cex4): the Assist prompt of its kind — `decisionJudge`,
 * `subprocessJudge`, `askDeputy` (utils/assistPrompts.ts) — chosen in the configuration, filled with the question's
 * placeholders (utils/processDeputy.ts deputyQuestionValues).
 */

import { buildAssistPrompt, type AssistPromptsSection } from './assistPrompts';
import { deputyAssistUse, deputyQuestionValues, type DeputyQuestion } from './processDeputy';
import { loadSendToChatConfig } from './sendToChatConfig';

/** The deputy's prompt for `q`, from the Assist prompt chosen for its kind. */
export function deputyQuestionPrompt(q: DeputyQuestion, section?: AssistPromptsSection): string {
    let assist = section;
    if (!assist) {
        try { assist = (loadSendToChatConfig() as { assistPrompts?: AssistPromptsSection } | undefined)?.assistPrompts; } catch { assist = undefined; }
    }
    return buildAssistPrompt(assist, deputyAssistUse(q.kind), deputyQuestionValues(q));
}
