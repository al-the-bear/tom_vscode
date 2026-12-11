/**
 * Asks of agents handed to a deputy (collab_execution 07_cex4, part autonomous-processes § 6; the setting:
 * utils/deputySetting.ts). An agent's ask raised while a process runs in the queue opens as always; with a deputy
 * set, the panel shows *answered by the judge in 15 min unless you answer*, and when the minutes are over the
 * question goes to the deputy — the judge as a judge item in the quest keeper's lane (the asking lane is busy with the
 * asking turn), the coordinator and the quest keeper as a message item (kind `deputy-question`) at the front of their
 * lane. The deputy answers with tomAi_answerForUser (the ask records who it was handed to); its answer reaches the
 * asking turn marked *answered for the user by …*. A deputy that does not answer within its patience gives the ask
 * back to the user: its item is withdrawn when it has not started, and the ask waits for the user again.
 *
 * vscode-free: the queue, the setting and the panel come in as {@link DeputyAskPorts}.
 */

import { deputyTarget, patienceOver, type DeputyTarget } from '../utils/processDeputy';
import { handOverNote, type ResolvedDeputySetting } from '../utils/deputySetting';
import type { ProcessDeputy } from '../utils/processDefinition';

/** An open ask, as the hand-over reads it. */
export interface HandableAsk {
    id: string;
    kind: string;
    run: string;
    quest: string;
    title: string;
    data: Record<string, unknown>;
    queueItemId?: string;
}

/** The ask kinds the setting covers (never approvals or plans). */
export const HANDABLE_ASK_KINDS: readonly string[] = ['question', 'picker', 'mdBrowser'];

export interface DeputyAskPorts {
    /** The setting for an ask of queue item `queueItemId` in `run`; undefined when the ask is not covered (no queued process). */
    setting(ask: HandableAsk): ResolvedDeputySetting | undefined;
    /** Queue the deputy's question; answers its item's id (undefined: it could not be queued). */
    handOver(ask: HandableAsk, target: DeputyTarget): Promise<string | undefined>;
    /** Withdraw the deputy's item when it has not started; answers whether it was withdrawn. */
    withdraw(itemId: string): boolean;
    /** The ask's note line (undefined clears it). */
    note(askId: string, text: string | undefined): void;
    patienceMinutes(): number;
    now(): Date;
    setTimer(ms: number, fn: () => void): () => void;
}

/** An ask handed to a deputy. */
export interface HandedAsk {
    quest: string;
    run: string;
    deputy: ProcessDeputy;
    item: string;
    since: number;
}

export class DeputyAsks {
    private readonly timers = new Map<string, () => void>();
    private readonly handed = new Map<string, HandedAsk>();
    private readonly open = new Map<string, HandableAsk>();

    constructor(private readonly p: DeputyAskPorts) {}

    /** An ask opened: covered and a deputy set — its note now, the hand-over when the minutes are over. */
    opened(ask: HandableAsk): ResolvedDeputySetting | undefined {
        if (!HANDABLE_ASK_KINDS.includes(ask.kind)) { return undefined; }
        const setting = this.p.setting(ask);
        if (!setting || setting.who === 'user') { return setting; }
        this.open.set(ask.id, ask);
        const deputy = setting.who;
        this.p.note(ask.id, handOverNote(deputy, setting.afterMinutes));
        this.timers.set(ask.id, this.p.setTimer(setting.afterMinutes * 60_000, () => { void this.handOver(ask.id, deputy); }));
        return setting;
    }

    /** The ask was answered or closed: its timer and hand-over go. */
    closed(askId: string): void {
        this.timers.get(askId)?.();
        this.timers.delete(askId);
        this.open.delete(askId);
        this.handed.delete(askId);
    }

    /** Hand ask `askId` to `deputy` now. Answers the hand-over, or undefined when the ask is gone or could not be handed. */
    async handOver(askId: string, deputy: ProcessDeputy): Promise<HandedAsk | undefined> {
        this.timers.delete(askId);
        const ask = this.open.get(askId);
        if (!ask || this.handed.has(askId)) { return undefined; }
        // The judge answers in the quest keeper's lane: the asking lane is held by the asking turn.
        const target = deputy === 'judge'
            ? { ...deputyTarget('judge', { quest: ask.quest, run: ask.run }), run: 'quest-keeper' }
            : deputyTarget(deputy, { quest: ask.quest, run: ask.run });
        const item = await this.p.handOver(ask, target);
        if (!item) { this.p.note(askId, undefined); return undefined; }
        const handed = { quest: target.quest, run: target.run, deputy, item, since: this.p.now().getTime() };
        this.handed.set(askId, handed);
        this.p.note(askId, `handed to the ${deputy === 'questKeeper' ? 'quest keeper' : deputy} (${target.run}) — you may still answer`);
        return handed;
    }

    /** Who ask `askId` was handed to. */
    handedTo(askId: string): HandedAsk | undefined {
        return this.handed.get(askId);
    }

    /** The deputies' patience: asks unanswered too long go back to the user. Answers the asks given back. */
    tick(): string[] {
        const back: string[] = [];
        const now = this.p.now().getTime();
        for (const [askId, h] of [...this.handed]) {
            if (!patienceOver(h.since, now, this.p.patienceMinutes())) { continue; }
            this.p.withdraw(h.item);
            this.handed.delete(askId);
            this.p.note(askId, `${h.deputy === 'questKeeper' ? 'the quest keeper' : `the ${h.deputy}`} did not answer: it waits for you`);
            back.push(askId);
        }
        return back;
    }
}
