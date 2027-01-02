/**
 * Whether another quest has a lane (lanevis1): what a sender in one window can see of the lanes of a quest whose
 * window is elsewhere, or not open. tomAi_sendItemToQuest and its done notification check their `run` with it, so a
 * lane tomAi_createProcessRun just made in the target is taken at once:
 *
 *   - the lanes the sender's stores name for it (todo processes in progress; `questRunExists`);
 *   - a session of the target named `<session>@<run>` (a new lane's default session);
 *   - a lane a live window of the target reports in its state file (its `runs`: the target writes it before it
 *     answers the creation);
 *   - a lane created through the target's inbox, not taken yet (a `createLane` request still waiting for its window).
 *
 * Pure: the sources are passed in.
 */

import { normalizeRun } from './processRuns';
import { liveWindowsOf, type HeartbeatState } from './windowHeartbeat';

/** A window state as it names its runs. */
export type LaneReportingWindow = HeartbeatState & { runs?: ReadonlyArray<{ run: string }> };

/** Where the lanes of a quest are read. */
export interface TargetLaneSources {
    /** The sender's own stores (`questRunExists`). */
    storesName(quest: string, run: string): boolean;
    /** The target quest's session names. */
    sessionNames(quest: string): readonly string[];
    /** Every window state file of this machine. */
    windowStates(): readonly LaneReportingWindow[];
    /** The requests to the quest no window took yet. */
    pendingRequests(quest: string): ReadonlyArray<{ type?: string; input?: Record<string, unknown> }>;
    now(): number;
}

/** Whether quest `quest` has lane `run` as far as a sender can see (see the module comment). */
export function targetLaneKnown(sources: TargetLaneSources, quest: string, run: string): boolean {
    const lane = normalizeRun(run);
    if (sources.storesName(quest, lane)) { return true; }
    if (sources.sessionNames(quest).some((name) => name.endsWith(`@${lane}`))) { return true; }
    const live = liveWindowsOf(sources.windowStates(), quest, sources.now()) as LaneReportingWindow[];
    if (live.some((w) => (w.runs ?? []).some((r) => normalizeRun(r.run) === lane))) { return true; }
    return sources.pendingRequests(quest).some((r) => r.type === 'createLane' && typeof r.input?.run === 'string' && normalizeRun(r.input.run) === lane);
}
