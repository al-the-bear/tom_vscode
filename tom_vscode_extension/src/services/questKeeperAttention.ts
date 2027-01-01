/* eslint-disable @typescript-eslint/naming-convention -- the keys are the keeper's item kinds */
/**
 * When the quest keeper cannot queue one of its items (keeperkind1): the queue refuses it — e.g. the informed session's
 * conversation cannot be continued by the keeper's profile — and the keeper would retry on every heartbeat, silently.
 * {@link guardKeeperEnqueue} wraps the keeper's enqueue: a refusal still throws (the keeper's own handling stays), and
 * the first refusal of each kind and reason leaves a Needs-attention entry naming the session and the reason. vscode-free.
 */

import type { KeeperItemKind } from '../utils/keeperItems';

/** What the keeper was doing when the item could not be queued, as the entry says it. */
const WHAT: Readonly<Record<KeeperItemKind, string>> = {
    'read-in': 'its read-in',
    'what-changed': 'a what-changed prompt',
    heartbeat: 'a heartbeat',
    compaction: 'the summary of a compaction',
    reseed: 'the re-seed of a compaction (the summary was written, the conversation cleared)',
};

/** `enqueue` with the refusals reported once each (see the module comment). */
export function guardKeeperEnqueue(
    enqueue: (text: string, kind: KeeperItemKind) => Promise<{ id: string }>,
    ctx: { quest: string; session: string; attention: (title: string, text: string) => void; reported?: Set<string> },
): (text: string, kind: KeeperItemKind) => Promise<{ id: string }> {
    const reported = ctx.reported ?? new Set<string>();
    return async (text, kind) => {
        try {
            return await enqueue(text, kind);
        } catch (err) {
            const reason = err instanceof Error ? err.message : String(err);
            const key = `${kind}\u0000${reason}`;
            if (!reported.has(key)) {
                reported.add(key);
                ctx.attention(
                    `Quest keeper: ${kind === 'reseed' || kind === 'compaction' ? 'the compaction' : kind} of ${ctx.session} cannot go on`,
                    `The quest keeper of quest ${ctx.quest} could not queue ${WHAT[kind] ?? kind} in the session \`${ctx.session}\`: ${reason}\n\n`
                    + `It retries on every heartbeat; until it succeeds the sessions based on \`${ctx.session}\` wait. `
                    + '**Start the quest keeper fresh** (QUEST KEEPER) clears its conversation and reads the quest in again.',
                );
            }
            throw err;
        }
    };
}
