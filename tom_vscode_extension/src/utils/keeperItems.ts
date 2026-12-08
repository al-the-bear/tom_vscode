/**
 * The items of the informed session `default@quest-keeper` (collab_execution 02_cex4; the session's service:
 * services/questKeeper.ts). A queue item carries its kind in `keeperKind` (entry file `keeper-kind`). Pure.
 *
 * - `read-in`: the read-in prompt, queued when the session is first needed and by **Inform now**;
 * - `compaction`: the summary of the session's state, after a what-changed prompt or a heartbeat;
 * - `reseed`: the new conversation after a compaction, started from the kept summaries;
 * - `what-changed`: a what-changed prompt (02_cex5);
 * - `heartbeat`: the quest keeper's heartbeat (02_cex6).
 */

export type KeeperItemKind = 'read-in' | 'compaction' | 'reseed' | 'what-changed' | 'heartbeat';

export const KEEPER_ITEM_KINDS: readonly KeeperItemKind[] = ['read-in', 'compaction', 'reseed', 'what-changed', 'heartbeat'];

export function isKeeperItemKind(value: unknown): value is KeeperItemKind {
    return typeof value === 'string' && (KEEPER_ITEM_KINDS as readonly string[]).includes(value);
}
