/**
 * The manual way of a release phase todo, the pure part (collab_execution 08_cex11; the service:
 * services/releaseManualLane.ts). The lane is the owning quest's only — the run that queued the release phase todo,
 * normally its release's lane — built from `buildReleaseTodoLane` (utils/releaseTodoPlan.ts):
 *
 * - the run's chat variables `release` and `releaseTodoId` are set when the lane is queued ({@link laneVariables});
 * - per phase the GROUP items of the quest's own groups (a TODO item for a single own todo), each followed by its
 *   `Notify <member>-<release phase todo>`;
 * - between the phases a **Wait** for the earlier phase's own Notifies and the **phase hold** for the members in
 *   other quests and the partner members (and every earlier member, read from the todo files on disk);
 * - after the release phase todo's last phase `Notify done-<release phase todo>`, and after the release's last
 *   release phase todo `Notify done-<release todo>`.
 *
 * {@link manualLaneRebuild}: what a re-plan changes — the items not yet sent go, the lane is built again and every
 * entry not kept (sent, running or failed) is queued anew.
 *
 * Vscode-free.
 */

import type { QueueControl } from './queueControlItems';
import { buildReleaseTodoLane, laneItemKey, type LaneItem, type PlanLookup, type ReleaseTodoPlan } from './releaseTodoPlan';

/** One entry of the manual lane: a control item, or a walk of an own group (a single own todo). */
export type ManualLaneEntry =
    | { key: string; kind: 'control'; control: QueueControl }
    | { key: string; kind: 'group' | 'todo'; quest: string; id: string };

/** The chat variables the lane sets in its run. */
export const RELEASE_VARIABLE = 'release';
export const RELEASE_TODO_VARIABLE = 'releaseTodoId';

/** The chat variables the lane's run gets: `release` and `releaseTodoId`. */
export function laneVariables(plan: Pick<ReleaseTodoPlan, 'release' | 'releaseTodo'>): Record<string, string> {
    return { ...(plan.release ? { [RELEASE_VARIABLE]: plan.release } : {}), [RELEASE_TODO_VARIABLE]: plan.releaseTodo };
}

/** Whether `item` of the release todo's lane belongs to the release phase todo `phaseTodo`. */
function belongsTo(item: LaneItem, phaseTodo: string): boolean {
    if (item.kind !== 'notify') { return item.phaseTodo === phaseTodo; }
    return item.name === `done-${phaseTodo}` || item.name.endsWith(`-${phaseTodo}`);
}

/** `<quest>/<id>` split (an id alone: the owner's). */
function split(ref: string, quest: string): [string, string] {
    const slash = ref.indexOf('/');
    return slash < 0 ? [quest, ref] : [ref.slice(0, slash), ref.slice(slash + 1)];
}

/** The manual lane of the release phase todo `phaseTodo` of `plan`. */
export function manualLaneFor(plan: ReleaseTodoPlan, lookup: PlanLookup, phaseTodo: string): ManualLaneEntry[] {
    const pt = plan.phaseTodos.find((p) => p.id === phaseTodo);
    if (!pt) { return []; }
    const release = plan.release;
    const entries: ManualLaneEntry[] = [];
    const notifyOf = (name: string): ManualLaneEntry => ({ key: `notify:${name}`, kind: 'control', control: { kind: 'notify-names', names: [name], ...(release ? { release } : {}) } });
    // The own members' Notifies per phase, for the Wait before the next phase.
    const namesOfPhase = new Map<number, string[]>();
    let phase = 0;
    for (const item of buildReleaseTodoLane(plan, lookup).filter((i) => belongsTo(i, phaseTodo))) {
        switch (item.kind) {
            case 'phase-hold': {
                phase = item.phase;
                const before = namesOfPhase.get(item.phase - 1) ?? [];
                if (before.length) {
                    entries.push({ key: `wait:${phaseTodo}#${item.phase}`, kind: 'control', control: { kind: 'wait-notifications', names: [...before], ...(release ? { release } : {}) } });
                }
                entries.push({ key: laneItemKey(item), kind: 'control', control: { kind: 'phase-hold', releaseTodo: plan.releaseTodo, phaseTodo, phase: item.phase } });
                break;
            }
            case 'group':
            case 'todo': {
                phase = item.phase;
                const [quest, id] = split(item.ref, plan.quest);
                entries.push({ key: laneItemKey(item), kind: item.kind, quest, id });
                break;
            }
            case 'notify':
                if (item.name !== `done-${phaseTodo}`) { namesOfPhase.set(phase, [...(namesOfPhase.get(phase) ?? []), item.name]); }
                entries.push(notifyOf(item.name));
                break;
        }
    }
    const last = [...plan.phaseTodos].sort((a, b) => a.order - b.order).at(-1);
    if (last?.id === phaseTodo) { entries.push(notifyOf(`done-${plan.releaseTodo}`)); }
    return entries;
}

/** One queued entry of the lane: its key and the queue item. */
export interface LaneSlot {
    key: string;
    item: string;
}

/** What a re-plan does to a lane. */
export interface LaneRebuild {
    /** The items taken out (not yet sent). */
    remove: string[];
    /** The slots kept (sent, running or failed), in their order. */
    keep: LaneSlot[];
    /** The entries queued anew at the lane's end, in order. */
    add: ManualLaneEntry[];
}

const UNSENT = new Set(['staged', 'pending']);

/** A re-plan: the items not yet sent go; every entry of the new lane not among the kept slots is queued anew. */
export function manualLaneRebuild(recorded: readonly LaneSlot[], statusOf: (item: string) => string | undefined, fresh: readonly ManualLaneEntry[]): LaneRebuild {
    const remove: string[] = [];
    const keep: LaneSlot[] = [];
    for (const slot of recorded) {
        const status = statusOf(slot.item);
        if (status === undefined) { continue; }
        if (UNSENT.has(status)) { remove.push(slot.item); } else { keep.push(slot); }
    }
    const kept = new Set(keep.map((s) => s.key));
    return { remove, keep, add: fresh.filter((e) => !kept.has(e.key)) };
}
