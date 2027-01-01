/**
 * A quest keeper request too large for the model's context (keepersize1).
 *
 * - **Before sending**, an item of the informed session (read-in, heartbeat, what-changed, compaction, re-seed) whose
 *   prompt is estimated above {@link KEEPER_PROMPT_TOKEN_BUDGET} is not sent: the conversation, the system prompt and
 *   the tool definitions need the rest of the context. Its own prompts are bounded by construction (a what-changed
 *   prompt lists at most 100 entries by id and title, services/whatChanged.ts), so this is the backstop.
 * - **A refusal** (`Prompt is too long`) is never retried (utils/queueRetryTransitions.ts `isUnretryableRequestError`).
 * - Either way the item stops in `error` and a **Needs attention** entry names the parts and their sizes, with
 *   *Start the quest keeper fresh* (the failed item removed, the informed session's conversation forgotten, a new
 *   read-in queued), *Resend* and *Leave it*.
 * - Compaction stays the transports': the Agent SDK compacts its conversation itself, the direct API sends the
 *   history the extension's compaction bounds. This module only measures and reports.
 *
 * vscode-free.
 */

import { estimateTokens } from './historyPayloadBound';

/** The most tokens a quest keeper prompt may have (estimated): a tenth of a 1M context, the rest for the session, system prompt and tools. */
export const KEEPER_PROMPT_TOKEN_BUDGET = 100_000;

/** The answers of the Needs attention entry. */
export const OVER_LIMIT_ACTIONS = {
    fresh: 'keeper-fresh',
    resend: 'keeper-resend',
    leave: 'keeper-leave',
} as const;

/** The sizes a refusal names: `the request is ~N tokens (limit L) but this conversation is only ~C tokens`. */
export interface RefusalSizes {
    requestTokens?: number;
    limitTokens?: number;
    conversationTokens?: number;
}

/** The sizes in a `Prompt is too long` message (each absent when the message does not give it). */
export function parseRefusalSizes(text: string | undefined): RefusalSizes {
    const num = (re: RegExp): number | undefined => {
        const m = re.exec(text ?? '');
        return m ? Number(m[1].replace(/[,_]/g, '')) : undefined;
    };
    const out: RefusalSizes = {};
    const req = num(/request is ~?([\d,_]+) tokens/i) ?? num(/prompt is too long:\s*([\d,_]+) tokens/i);
    const lim = num(/\(limit ([\d,_]+)\)/i) ?? num(/tokens > ([\d,_]+) maximum/i);
    const conv = num(/conversation is only ~?([\d,_]+) tokens/i);
    if (req !== undefined) { out.requestTokens = req; }
    if (lim !== undefined) { out.limitTokens = lim; }
    if (conv !== undefined) { out.conversationTokens = conv; }
    return out;
}

/** A quest keeper item measured before sending. */
export interface KeeperPromptCheck {
    promptTokens: number;
    budget: number;
    over: boolean;
}

/** The estimate of a keeper prompt against the budget. */
export function checkKeeperPrompt(text: string, budget = KEEPER_PROMPT_TOKEN_BUDGET): KeeperPromptCheck {
    const promptTokens = estimateTokens(text ?? '');
    return { promptTokens, budget, over: promptTokens > budget };
}

/** What the entry is about. */
export interface OverLimitReport {
    quest: string;
    itemId: string;
    keeperKind: string;
    /** `budget`: stopped before sending; `refused`: the model refused it. */
    cause: 'budget' | 'refused';
    promptTokens: number;
    budget: number;
    sizes?: RefusalSizes;
}

const fmt = (n: number | undefined): string => (n === undefined ? 'unknown' : `~${n.toLocaleString('en-US')}`);

/** The Needs attention entry for `r`: title, Markdown text, the three answers. */
export function overLimitAttention(r: OverLimitReport): { title: string; text: string; actions: Array<{ id: string; label: string; kind: 'answer' }> } {
    const s = r.sizes ?? {};
    const rest = s.requestTokens !== undefined && s.conversationTokens !== undefined ? s.requestTokens - s.conversationTokens : undefined;
    const lines = [
        r.cause === 'budget'
            ? `The quest keeper's ${r.keeperKind} item \`${r.itemId}\` was not sent: its prompt is over the quest keeper's budget.`
            : `The model refused the quest keeper's ${r.keeperKind} item \`${r.itemId}\` as too long for its context. It is not retried: the same request would be refused again.`,
        '',
        '| Part | Tokens |',
        '| --- | ---: |',
        `| This prompt (estimated) | ${fmt(r.promptTokens)} |`,
        `| Quest keeper prompt budget | ${fmt(r.budget)} |`,
        ...(s.requestTokens !== undefined ? [`| The whole request (as refused) | ${fmt(s.requestTokens)} |`] : []),
        ...(s.limitTokens !== undefined ? [`| The model's limit | ${fmt(s.limitTokens)} |`] : []),
        ...(s.conversationTokens !== undefined ? [`| The conversation (as the model counted it) | ${fmt(s.conversationTokens)} |`] : []),
        ...(rest !== undefined && rest > 0 ? [`| The rest: system prompt, tool definitions, attachments (as the model counted it) | ${fmt(rest)} |`] : []),
        '',
        '**Start the quest keeper fresh** removes this item, forgets the informed session\'s conversation and queues a new read-in (the todo files and the trail hold what the item reported). **Resend** sends it again as it is. **Leave it** keeps the item in error.',
    ];
    return {
        title: `Quest keeper of ${r.quest}: a request too large for the context`,
        text: lines.join('\n'),
        actions: [
            { id: OVER_LIMIT_ACTIONS.fresh, label: 'Start the quest keeper fresh', kind: 'answer' },
            { id: OVER_LIMIT_ACTIONS.resend, label: 'Resend', kind: 'answer' },
            { id: OVER_LIMIT_ACTIONS.leave, label: 'Leave it', kind: 'answer' },
        ],
    };
}
