/**
 * The live side of a quest keeper request too large for the context (keepersize1, services/keeperOverLimit.ts): the
 * Needs attention entry in the machine's store, and what its answer does — *Start the quest keeper fresh* (the failed
 * item removed, QuestKeeper.startFresh), *Resend* (the item's last stage sent again), *Leave it*.
 *
 * The answer is read while the entry is open (every 10 seconds, at most 7 days, in this window's process only).
 */

import * as os from 'os';

import { closeAttentionItem, postAttentionItem, readAttentionEntry } from '../services/needsAttention';
import { OVER_LIMIT_ACTIONS, overLimitAttention, type OverLimitReport } from '../services/keeperOverLimit';
import { KEEPER_RUN } from '../services/questKeeper';
import { questKeeper } from '../services/questKeeperLive';
import { logQueue } from '../utils/queueLogger';

const POLL_MS = 10_000;
const MAX_WAIT_MS = 7 * 86_400_000;

/** What the answer acts on (the queue manager passes itself). */
export interface OverLimitQueue {
    getById(id: string): { status: string } | undefined;
    remove(id: string): void;
    resendLastPrompt(id: string): Promise<void>;
}

/** Post the entry for `report` and act on its answer. Answers the entry's id (undefined: it could not be written). */
export function reportKeeperOverLimit(report: OverLimitReport, queue: OverLimitQueue): string | undefined {
    const entry = overLimitAttention(report);
    const posted = postAttentionItem({
        title: entry.title, text: entry.text, mode: 'wait', actions: entry.actions,
        source: { host: os.hostname(), quest: report.quest, run: KEEPER_RUN, script: 'quest keeper (keepersize1)', pid: process.pid },
    });
    if (!posted.ok) {
        logQueue(`Quest keeper: the Needs attention entry for ${report.itemId} could not be written: ${posted.error}`);
        return undefined;
    }
    const id = posted.item.id;
    logQueue(`Quest keeper: ${report.itemId} stopped (${report.cause}, prompt ~${report.promptTokens} tokens); Needs attention ${id}`);
    const started = Date.now();
    const timer = setInterval(() => {
        const e = readAttentionEntry(id);
        if (!e || (e.closed && !e.answer) || Date.now() - started > MAX_WAIT_MS) { clearInterval(timer); return; }
        if (!e.answer) { return; }
        clearInterval(timer);
        void act(e.answer.action, report, queue).finally(() => { closeAttentionItem(id); });
    }, POLL_MS);
    return id;
}

async function act(action: string, report: OverLimitReport, queue: OverLimitQueue): Promise<void> {
    try {
        if (action === OVER_LIMIT_ACTIONS.fresh) {
            if (queue.getById(report.itemId)) { queue.remove(report.itemId); }
            const r = await questKeeper()?.startFresh();
            logQueue(`Quest keeper: started fresh on the user's answer — ${report.itemId} removed${r?.readInId ? `, read-in ${r.readInId} queued` : r?.reason ? `; ${r.reason}` : ''}`);
        } else if (action === OVER_LIMIT_ACTIONS.resend) {
            if (queue.getById(report.itemId)) { await queue.resendLastPrompt(report.itemId); }
            logQueue(`Quest keeper: ${report.itemId} resent on the user's answer`);
        }
    } catch (err) {
        logQueue(`Quest keeper: the answer to ${report.itemId} failed: ${String(err)}`);
    }
}
