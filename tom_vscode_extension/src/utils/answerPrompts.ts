/**
 * The prompts the Q&A page queues from an answer of tomAi_answerUser
 * (vscimpb184): the answer's question blocks (the review syntax, the same as
 * the ask tools and the MD Browser read, utils/mdQuestions.ts) with the
 * answer the agent filled in, and the two standard prompts every answer
 * offers:
 *
 * - **Send prompt** — the template `answer-tool-template`: the answer, the
 *   option picked per question block, the user's words;
 * - **Give me more details** — the template `answer-more-details`: the agent
 *   explains the question or answer further and replaces the answer
 *   (tomAi_answerUser with `replaces`).
 *
 * Both templates live in the one template store
 * (`anthropic.userMessageTemplates`, seeded by userMessageTemplateSeeds.ts)
 * and may be edited there. Their own placeholders — `${answerText}`,
 * `${answerTitle}`, `${answerId}`, `${choices}`, `${userText}`, `${run}`,
 * `${todo}` — are filled here when the button is clicked; every other
 * placeholder (`${quest}`, `${role}`, …) is left for the placeholder engine
 * when the prompt is sent.
 *
 * vscode-free and pure.
 */

import { readMdQuestions, type MdQuestionOption } from './mdQuestions';
import { escapePlaceholders } from './placeholderEscape';

export const ANSWER_TOOL_TEMPLATE_ID = 'answer-tool-template';
export const ANSWER_MORE_DETAILS_TEMPLATE_ID = 'answer-more-details';

/** A question block of an answer, as the Q&A page shows it. */
export interface AnswerQuestionBlock {
    id: string;
    topic: string;
    /** The question's text after its topic. */
    text: string;
    options: MdQuestionOption[];
    /** The recommended option's letter, or null. */
    recommended: string | null;
    /** The answer written in the block (the agent's), '' when none. */
    answer: string;
    /** Who wrote it: the parenthesis of `**Answer (night mode, agent):**`; '' for a plain `**Answer:**`. */
    answeredBy: string;
    /** The option letter the answer starts with, or null. */
    letter: string | null;
}

/** An `**Answer (who):** text` line of a block (a night decision's, an individual answer). */
const NAMED_ANSWER = /^\s*(?:>\s*)*\*\*Answer \(([^)]*)\):\*\*\s*(.*)$/;

/** The option letter an answer starts with: `(b)`, `**(b)**`, `b)`. */
export function answerLetter(answer: string): string | null {
    const m = /^\s*\**\s*\(?([a-z])\)\**(?:\s|$|[—:.,-])/i.exec(answer);
    return m ? m[1].toLowerCase() : null;
}

/** The question blocks of an answer's Markdown, with the answer each holds. */
export function answerQuestionBlocks(markdown: string): AnswerQuestionBlock[] {
    const lines = markdown.replace(/\r\n|\r/g, '\n').split('\n');
    const questions = readMdQuestions(markdown);
    return questions.map((q, i) => {
        let answer = q.answer.trim();
        let answeredBy = '';
        if (!answer) {
            // No team answer: the block's named answer (the night decisions' `**Answer (night mode, agent):**`).
            const end = i + 1 < questions.length ? questions[i + 1].line - 1 : lines.length;
            for (let k = q.line - 1; k < end; k++) {
                const m = NAMED_ANSWER.exec(lines[k]);
                if (m) {
                    answeredBy = m[1].trim();
                    answer = m[2].trim();
                    break;
                }
            }
        }
        return {
            id: q.id, topic: q.topic, text: q.text, options: q.options, recommended: q.recommended,
            answer, answeredBy, letter: answer ? answerLetter(answer) : null,
        };
    });
}

/** What the user chose in one block: a letter and / or words. */
export interface BlockChoice {
    letter?: string;
    text?: string;
}

/**
 * The `${choices}` text: one line per question block, its id, the option
 * picked (or the agent's, kept) and the user's words for it. A block the user
 * left alone says it keeps the agent's answer.
 */
export function choicesText(blocks: readonly AnswerQuestionBlock[], picks: Readonly<Record<string, BlockChoice>>): string {
    if (!blocks.length) { return '(the answer has no question blocks)'; }
    return blocks.map((b) => {
        const pick = picks[b.id] ?? {};
        const letter = pick.letter?.toLowerCase();
        const words = pick.text?.trim();
        let line: string;
        if (letter && letter !== b.letter) {
            line = `- ${b.id} (${b.topic}): (${letter}) — changed${b.letter ? ` from your (${b.letter})` : ''}`;
        } else if (letter) {
            line = `- ${b.id} (${b.topic}): (${letter}) — kept, as you answered`;
        } else {
            line = `- ${b.id} (${b.topic}): ${b.letter ? `(${b.letter}) — kept, as you answered` : 'no option picked'}`;
        }
        return words ? `${line}; my words: ${words.replace(/\s*\n\s*/g, ' ')}` : line;
    }).join('\n');
}

/** The values a template is filled with. */
export interface AnswerPromptValues {
    answerText: string;
    answerTitle: string;
    answerId: string;
    choices: string;
    userText: string;
    run: string;
    todo: string;
}

/**
 * `template` with the answer placeholders filled; any other `${…}` is left for
 * the placeholder engine. The values are escaped (`$${`), so a `${…}` written
 * in the answer or the user's words reaches the agent as written.
 */
export function fillAnswerTemplate(template: string, values: AnswerPromptValues): string {
    return template.replace(/(?<!\$)\$\{(answerText|answerTitle|answerId|choices|userText|run|todo)\}/g, (_, key: keyof AnswerPromptValues) => escapePlaceholders(values[key]));
}

/** The values of an answer, the user's picks and words. */
export function answerPromptValues(
    answer: { id: string; title: string; answer: string; run: string; todo?: string },
    picks: Readonly<Record<string, BlockChoice>>,
    userText: string,
): AnswerPromptValues {
    return {
        answerText: answer.answer,
        answerTitle: answer.title,
        answerId: answer.id,
        choices: choicesText(answerQuestionBlocks(answer.answer), picks),
        userText: userText.trim() || '(nothing more)',
        run: answer.run || 'default',
        todo: answer.todo || '(none)',
    };
}

export const ANSWER_TOOL_TEMPLATE_NAME = 'Answer: send my choices';
export const ANSWER_TOOL_TEMPLATE_DESCRIPTION =
    'The Q&A page\'s Send prompt under an answer of tomAi_answerUser: the answer, the option picked per question block and the user\'s words, for the agent to act on. Placeholders filled on the click: ${answerText}, ${answerTitle}, ${answerId}, ${choices}, ${userText}, ${run}, ${todo}.';
export const ANSWER_TOOL_TEMPLATE_BODY =
    'My response to your answer "${answerTitle}" (run ${run}, todo ${todo}).\n\n'
    + '## My choices\n\n${choices}\n\n'
    + '## My words\n\n${userText}\n\n'
    + '## Your answer\n\n${answerText}\n\n'
    + '## What to do\n\n'
    + 'Act on my choices and words. Where I picked another option than the one you took, undo what you did for yours '
    + '(revert its commits, reopen or change its todo) and do what my option says; where I kept yours, leave it as it is. '
    + 'Where my words ask a question, answer it with `tomAi_answerUser`. Report what you changed.';

export const ANSWER_MORE_DETAILS_TEMPLATE_NAME = 'Answer: give me more details';
export const ANSWER_MORE_DETAILS_TEMPLATE_DESCRIPTION =
    'The Q&A page\'s Give me more details under an answer of tomAi_answerUser: the agent explains the question or answer further and replaces the answer with the elaborated one. Placeholders filled on the click: ${answerText}, ${answerTitle}, ${answerId}, ${choices}, ${userText}, ${run}, ${todo}.';
export const ANSWER_MORE_DETAILS_TEMPLATE_BODY =
    'Give me more details on your answer "${answerTitle}" (run ${run}, todo ${todo}).\n\n'
    + '## My words\n\n${userText}\n\n'
    + '## Your answer\n\n${answerText}\n\n'
    + '## What to do\n\n'
    + 'Elaborate on this answer: explain the problem behind it, and for every question block in it each option in full '
    + '(what it means, what follows, the effort, the risk, why it could be the better choice) and why you recommend or took the one you did. '
    + 'Answer what my words ask. Then update the answer: call `tomAi_answerUser` with `replaces: "${answerId}"`, the same title and the elaborated text, '
    + 'keeping its question blocks in the review syntax with the answers filled in as they are and its suggested prompts. '
    + 'Change nothing else: this is an explanation, not a decision.';

/** The two templates, as the template store holds them. */
export function answerTemplateEntries(): Array<{ id: string; name: string; description: string; template: string }> {
    return [
        { id: ANSWER_TOOL_TEMPLATE_ID, name: ANSWER_TOOL_TEMPLATE_NAME, description: ANSWER_TOOL_TEMPLATE_DESCRIPTION, template: ANSWER_TOOL_TEMPLATE_BODY },
        { id: ANSWER_MORE_DETAILS_TEMPLATE_ID, name: ANSWER_MORE_DETAILS_TEMPLATE_NAME, description: ANSWER_MORE_DETAILS_TEMPLATE_DESCRIPTION, template: ANSWER_MORE_DETAILS_TEMPLATE_BODY },
    ];
}

/** The answer a prompt is made from. */
export interface AnswerPromptSource {
    id: string;
    title: string;
    answer: string;
    quest: string;
    run: string;
    todo?: string;
}

export type AnswerPromptKind = 'send' | 'details';

/**
 * The text of a Send prompt (`send`) or Give me more details (`details`)
 * prompt: the template `body` (the store's, else the built-in one) filled.
 */
export function answerPromptText(
    kind: AnswerPromptKind,
    source: AnswerPromptSource,
    picks: Readonly<Record<string, BlockChoice>>,
    userText: string,
    body?: string,
): string {
    const template = body?.trim() ? body : kind === 'send' ? ANSWER_TOOL_TEMPLATE_BODY : ANSWER_MORE_DETAILS_TEMPLATE_BODY;
    return fillAnswerTemplate(template, answerPromptValues(source, picks, userText));
}

/** The picks a webview posted, checked: block id → a single letter and / or words. */
export function normalisePicks(raw: unknown): Record<string, BlockChoice> {
    const out: Record<string, BlockChoice> = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return out; }
    for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
        if (!v || typeof v !== 'object') { continue; }
        const { letter, text } = v as { letter?: unknown; text?: unknown };
        const choice: BlockChoice = {};
        if (typeof letter === 'string' && /^[a-z]$/i.test(letter)) { choice.letter = letter.toLowerCase(); }
        if (typeof text === 'string' && text.trim()) { choice.text = text; }
        if (choice.letter || choice.text) { out[id] = choice; }
    }
    return out;
}
