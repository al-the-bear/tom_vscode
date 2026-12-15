/**
 * The extra buttons of an ask (tomAi_askUser, vscimpb185), the blocking
 * counterpart of an answer's Send prompt and Give me more details
 * (utils/answerPrompts.ts):
 *
 * - **its prompts** (`prompts: [{label, text}]`, as tomAi_answerUser's
 *   suggestedPrompts): beside Send answers, each answers the ask with the
 *   user's choices and words as Send answers does, and queues its prompt to
 *   run after the turn, in the asking item's run and session;
 * - **Give me more details**, on every ask: answers the ask with the template
 *   `ask-more-details` — explain the questions in full and ask them again with
 *   tomAi_askUser — so the turn goes on with the explained questions.
 *
 * The template lives in the one template store
 * (`anthropic.userMessageTemplates`, seeded by userMessageTemplateSeeds.ts);
 * its placeholders `${askTitle}`, `${questions}` and `${userText}` are filled
 * here. The filled text is the ask's tool answer, which no placeholder pass
 * reads, so the values go in as they are.
 *
 * vscode-free and pure.
 */

/** A prompt an ask offers beside Send answers. */
export interface AskPrompt {
    label: string;
    text: string;
}

/** At most this many prompts per ask. */
export const MAX_ASK_PROMPTS = 8;

/** The input's `prompts`, checked: the problem (naming the entry) or the prompts as stored. */
export function checkAskPrompts(raw: unknown): { ok: true; prompts: AskPrompt[] } | { ok: false; error: string } {
    if (raw === undefined || raw === null) { return { ok: true, prompts: [] }; }
    if (!Array.isArray(raw)) { return { ok: false, error: '`prompts` must be a list of {label, text}' }; }
    if (raw.length > MAX_ASK_PROMPTS) { return { ok: false, error: `too many prompts (${raw.length}); the maximum is ${MAX_ASK_PROMPTS}` }; }
    const prompts: AskPrompt[] = [];
    for (let i = 0; i < raw.length; i++) {
        const p = raw[i] as { label?: unknown; text?: unknown } | null;
        const text = typeof p?.text === 'string' ? p.text : '';
        if (!text.trim()) { return { ok: false, error: `prompts[${i}]: \`text\` is required (the prompt to queue)` }; }
        const label = typeof p?.label === 'string' && p.label.trim() ? p.label.trim() : text.trim().split('\n')[0].slice(0, 60);
        prompts.push({ label, text });
    }
    return { ok: true, prompts };
}

/** The answer of an ask answered with prompt `prompt`: the answer, and that the prompt runs after the turn. */
export function answerWithPrompt(answer: string, prompt: AskPrompt, queued: { ok: true; where?: string } | { ok: false; error: string }): string {
    const note = queued.ok
        ? `(With this answer the user queued your prompt "${prompt.label}": it runs after this turn, in ${queued.where ?? 'this run and session'}. Do not do its work now.)`
        : `(The user chose your prompt "${prompt.label}", but it could not be queued: ${queued.error}.)`;
    return `${answer}${answer.trim() ? '\n\n' : ''}${note}`;
}

export const ASK_MORE_DETAILS_TEMPLATE_ID = 'ask-more-details';
export const ASK_MORE_DETAILS_TEMPLATE_NAME = 'Ask: give me more details';
export const ASK_MORE_DETAILS_TEMPLATE_DESCRIPTION =
    'The answer of an ask (tomAi_askUser) when the user clicks Give me more details: explain the questions in full and ask them again. Placeholders filled on the click: ${askTitle}, ${questions}, ${userText}.';
export const ASK_MORE_DETAILS_TEMPLATE_BODY =
    'I need more details before I can answer "${askTitle}".\n\n'
    + '## Your questions\n\n${questions}\n\n'
    + '## My words\n\n${userText}\n\n'
    + '## What to do\n\n'
    + 'Do not take the decision yourself. Explain each question in full: what it is about, why it is asked, '
    + 'every option (what it means, what follows, the effort, the risk, why it could be the better choice) and your recommendation with its reason. '
    + 'Answer what my words ask. Then call `tomAi_askUser` again with the explained questions (the same choices and prompts, the explanation in the question text) and wait for my answer.';

/** The ask-more-details entry, as the template store holds it. */
export function askMoreDetailsTemplateEntry(): { id: string; name: string; description: string; template: string } {
    return { id: ASK_MORE_DETAILS_TEMPLATE_ID, name: ASK_MORE_DETAILS_TEMPLATE_NAME, description: ASK_MORE_DETAILS_TEMPLATE_DESCRIPTION, template: ASK_MORE_DETAILS_TEMPLATE_BODY };
}

/** The answer of Give me more details: the template (`body`, else the built-in one) filled with the ask and the user's words. */
export function askMoreDetailsAnswer(ask: { title?: string; questions: readonly string[] }, userText: string, body?: string): string {
    const template = body?.trim() ? body : ASK_MORE_DETAILS_TEMPLATE_BODY;
    const values: Record<string, string> = {
        askTitle: ask.title?.trim() || 'your questions',
        questions: ask.questions.map((q, i) => `${i + 1}. ${q}`).join('\n'),
        userText: userText.trim() || '(nothing more)',
    };
    return template.replace(/(?<!\$)\$\{(askTitle|questions|userText)\}/g, (_, key: string) => values[key]);
}
