/**
 * The manual way of a release phase todo in the owning quest's lane (collab_execution 08_cex11; the lane's entries:
 * utils/releaseManualLane.ts). {@link queueManualLane} queues them in the run — the GROUP items as group walks in a
 * `per-iteration` session based on `default@quest-keeper`, never through a work type (`none`), the Notifies, the Waits
 * and the phase holds as control items — after setting the run's chat variables `release` and `releaseTodoId`.
 * {@link rebuildManualLane} is the re-plan (tomAi_updateReleaseTodo): the lane's run paused, the items not yet sent
 * taken out, the lane built again from the current plan and what is new queued at its end, the run's auto-send put
 * back.
 *
 * There is no lane in another quest and no merge todo: a provider publishes through its own release, and inside a
 * release every unit works on the release branch.
 *
 * vscode-free: the queue comes in through {@link ManualLanePorts}.
 */

import type { QueueControl } from '../utils/queueControlItems';
import type { ReleaseTodoPlan, PlanLookup } from '../utils/releaseTodoPlan';
import { laneVariables, manualLaneFor, manualLaneRebuild, type LaneSlot, type ManualLaneEntry } from '../utils/releaseManualLane';

/** The session the lane's group walks run in: one conversation per walked todo, from the quest's informed session. */
export const MANUAL_LANE_SESSION = { name: 'release-walk', basedOn: 'default@quest-keeper', mode: 'per-iteration' as const };

export interface ManualLanePorts {
    lookup: PlanLookup;
    /** Queue a control item at the end of `run`; answers its id. */
    enqueueControl(run: string, control: QueueControl): Promise<string>;
    /** Queue a GROUP (or TODO) item of `quest`/`id` at the end of `run`: work type none, in `session`; answers its id. */
    enqueueWalk(quest: string, run: string, kind: 'group' | 'todo', id: string, session: typeof MANUAL_LANE_SESSION): Promise<string>;
    setRunVariables(run: string, variables: Record<string, string>): void;
    itemStatus(id: string): string | undefined;
    removeItem(id: string): void;
    runAutoSend(run: string): boolean;
    /** Switch the lane's auto-send; `source` names who did it; `transient`: switched back within the same call (no USER NOTIFICATIONS entry). */
    setRunAutoSend(run: string, on: boolean, source: string, opts?: { transient?: boolean }): void;
}

async function queueEntries(ports: ManualLanePorts, run: string, entries: readonly ManualLaneEntry[]): Promise<LaneSlot[]> {
    const slots: LaneSlot[] = [];
    for (const e of entries) {
        const item = e.kind === 'control'
            ? await ports.enqueueControl(run, e.control)
            : await ports.enqueueWalk(e.quest, run, e.kind, e.id, MANUAL_LANE_SESSION);
        slots.push({ key: e.key, item });
    }
    return slots;
}

/** Queue the manual lane of `phaseTodo` in `run`; answers its slots (the first item first). */
export async function queueManualLane(ports: ManualLanePorts, plan: ReleaseTodoPlan, phaseTodo: string, run: string): Promise<LaneSlot[]> {
    const entries = manualLaneFor(plan, ports.lookup, phaseTodo);
    if (!entries.length) { throw new Error(`${phaseTodo} has nothing to run the manual way`); }
    ports.setRunVariables(run, laneVariables(plan));
    // Paused while it is queued: no item is sent before the lane is whole.
    const was = ports.runAutoSend(run);
    const source = `release manual lane: queuing the lane of ${phaseTodo}`;
    if (was) { ports.setRunAutoSend(run, false, source, { transient: true }); }
    try {
        return await queueEntries(ports, run, entries);
    } finally {
        if (was) { ports.setRunAutoSend(run, true, source, { transient: true }); }
    }
}

/** What a re-plan did to a lane. */
export interface ManualLaneRebuilt {
    lane: LaneSlot[];
    removed: string[];
    added: LaneSlot[];
}

/** The re-plan of the lane `recorded` of `phaseTodo` in `run`: rebuilt from the current phase on. */
export async function rebuildManualLane(ports: ManualLanePorts, plan: ReleaseTodoPlan, phaseTodo: string, run: string, recorded: readonly LaneSlot[]): Promise<ManualLaneRebuilt> {
    const was = ports.runAutoSend(run);
    const source = `release manual lane: rebuilding the lane of ${phaseTodo}`;
    if (was) { ports.setRunAutoSend(run, false, source, { transient: true }); }
    try {
        const r = manualLaneRebuild(recorded, (id) => ports.itemStatus(id), manualLaneFor(plan, ports.lookup, phaseTodo));
        for (const id of r.remove) { ports.removeItem(id); }
        ports.setRunVariables(run, laneVariables(plan));
        const added = await queueEntries(ports, run, r.add);
        return { lane: [...r.keep, ...added], removed: r.remove, added };
    } finally {
        if (was) { ports.setRunAutoSend(run, true, source, { transient: true }); }
    }
}
