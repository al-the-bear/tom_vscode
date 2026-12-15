/**
 * The queue summary a window writes into its state file (for
 * tomAi_getQuestWindowStatus) — pure, from the queue's items and defaults.
 */

import type { WindowQueueSummary } from './questWindowStatus';
import { DEFAULT_RUN_SESSION, canonicalSessionName } from './runSessions';
import { walkStageLabel, type WalkStageRun } from './groupWalkStages';

/** A queue item, as far as the summary reads it. */
export interface SummaryItem {
    id: string;
    status: string;
    originalText: string;
    sentAt?: string;
    transport?: string;
    anthropicProfileId?: string;
    session?: string;
    lastDispatched?: { kind: string; transport?: string; anthropicProfileId?: string; dispatchedAt?: string; walkStageIndex?: number };
    /** A walk's own stages (walkstages1): a `walkStage` dispatch is named by its stage, a review runs in its session. */
    walkStageRuns?: ReadonlyArray<Pick<WalkStageRun, 'kind' | 'todo' | 'session'>>;
    /** Its turn waits in tomAi_waitFor. */
    waitingFor?: { reason: string; until: string };
}

export interface SummaryQueue {
    items: readonly SummaryItem[];
    /** The run the settings are of (the window's). */
    run?: string;
    autoSend: boolean;
    /** The runs whose auto-send is off. */
    pausedRuns?: readonly string[];
    defaultTransport?: string;
    defaultProfileId?: string;
    defaultSession?: string;
}

const STAGE: Record<string, string> = { prePrompt: 'pre-prompt', main: 'main', followUp: 'follow-up' };

/** The first `max` characters of a prompt on one line. */
export function promptPreviewLine(text: string, max = 80): string {
    const line = text.replace(/\s+/g, ' ').trim();
    return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/**
 * The queue summed up: auto-send, paused (an item is sending while auto-send
 * is off), counts per status, the defaults, and the item being sent — its
 * stage, transport, profile and session as the last dispatch ran it, else as
 * the item and the defaults say.
 */
export function summarizeQueue(q: SummaryQueue): WindowQueueSummary {
    const counts: Record<string, number> = {};
    for (const item of q.items) { counts[item.status] = (counts[item.status] ?? 0) + 1; }
    const sending = q.items.find((i) => i.status === 'sending');
    const ld = sending?.lastDispatched;
    const transport = ld?.transport ?? sending?.transport ?? q.defaultTransport;
    const profileId = transport === 'anthropic' ? (ld?.anthropicProfileId ?? sending?.anthropicProfileId ?? q.defaultProfileId) : undefined;
    // A walk's own stage in flight (walkstages1): `stage: group start`, in the stage's session when it has one.
    const walkStage = ld?.kind === 'walkStage' ? sending?.walkStageRuns?.[ld.walkStageIndex ?? -1] : undefined;
    const stage = walkStage ? `stage: ${walkStageLabel(walkStage)}` : ld?.kind ? STAGE[ld.kind] : undefined;
    return {
        ...(q.run ? { run: q.run } : {}),
        autoSend: q.autoSend,
        ...(q.pausedRuns && q.pausedRuns.length ? { pausedRuns: [...q.pausedRuns] } : {}),
        paused: !!sending && !q.autoSend,
        counts,
        ...(q.defaultTransport ? { defaultTransport: q.defaultTransport } : {}),
        ...(q.defaultProfileId ? { defaultProfileId: q.defaultProfileId } : {}),
        ...(q.defaultSession ? { defaultSession: q.defaultSession } : {}),
        ...(sending ? {
            sending: {
                id: sending.id,
                preview: promptPreviewLine(sending.originalText),
                ...(stage ? { stage } : {}),
                ...(transport ? { transport } : {}),
                ...(profileId ? { profileId } : {}),
                ...(transport === 'anthropic' ? { session: canonicalSessionName(walkStage?.session ?? sending.session ?? q.defaultSession ?? DEFAULT_RUN_SESSION) } : {}),
                ...((ld?.dispatchedAt ?? sending.sentAt) ? { since: ld?.dispatchedAt ?? sending.sentAt } : {}),
                ...(sending.waitingFor ? { waitingFor: { reason: sending.waitingFor.reason, until: sending.waitingFor.until } } : {}),
            },
        } : {}),
    };
}
