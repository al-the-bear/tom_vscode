/**
 * A process's general settings while its item runs (collab_execution 04_cex7; the switches: utils/processSettings.ts).
 *
 * - **Where they apply:** at the run level of the run the process item runs in — written as run-level overrides when
 *   the item starts, restored to the run's own values when it ends, is aborted or removed, and applied again on a
 *   reload (from the items that carry them). The overrides belong to the item: two items' overrides never mix, and
 *   the one applied last wins for a switch both set.
 * - **The mechanisms:** each switch has an apply function registered by the part that builds its mechanism
 *   ({@link ProcessSettingsRuntime.register}): the what-changed triggers (handlers/whatChangedLive.ts) and
 *   `branches.autoMerge` (managers/promptQueueManager.ts, read where a merge step would be appended); review, leases,
 *   the quiet check and the heartbeats by the todos that build them. A switch without a
 *   registered mechanism is accepted and has no effect (it is reported as `inert`).
 * - **What a mechanism reads:** {@link ProcessSettingsRuntime.value} — the run's override, undefined when none.
 *
 * vscode-free.
 */

import { describeSettings, PROCESS_SETTING_SWITCHES, settingSwitches, switchValue } from '../utils/processSettings';

/** What the part that builds a switch's mechanism registers. */
export interface ProcessSettingApplier {
    /** The run now has `value` for the switch (the item's override). */
    apply(run: string, value: unknown): void;
    /** The run is back to its own value (no override of the switch left, or another item's when one remains). */
    restore(run: string, remaining: unknown): void;
}

export { describeSettings, PROCESS_SETTING_SWITCHES, settingSwitches, switchValue };

/** One item's overrides of a run. */
export interface ActiveProcessSettings {
    item: string;
    process: string;
    settings: Record<string, unknown>;
}

export class ProcessSettingsRuntime {
    private readonly appliers = new Map<string, ProcessSettingApplier>();
    /** Per run, the items' overrides in the order applied. */
    private readonly runs = new Map<string, ActiveProcessSettings[]>();

    /** Register the mechanism of switch `path`; answers the unregister function. The overrides already active apply to it at once. */
    register(path: string, applier: ProcessSettingApplier): () => void {
        this.appliers.set(path, applier);
        for (const run of this.runs.keys()) {
            const value = this.value(run, path);
            if (value !== undefined) { applier.apply(run, value); }
        }
        return () => { if (this.appliers.get(path) === applier) { this.appliers.delete(path); } };
    }

    /** Whether switch `path` has a mechanism. */
    has(path: string): boolean { return this.appliers.has(path); }

    /**
     * Apply item `item`'s settings (its process's `settings`) to run `run`. Answers the switches applied (a mechanism
     * took them) and the inert ones (no mechanism yet).
     */
    apply(run: string, item: string, process: string, settings: Record<string, unknown>): { applied: string[]; inert: string[] } {
        const list = (this.runs.get(run) ?? []).filter((a) => a.item !== item);
        list.push({ item, process, settings });
        this.runs.set(run, list);
        const applied: string[] = [];
        const inert: string[] = [];
        for (const { path, value } of settingSwitches(settings)) {
            const applier = this.appliers.get(path);
            if (!applier) { inert.push(path); continue; }
            applier.apply(run, value);
            applied.push(path);
        }
        return { applied, inert };
    }

    /** Restore what item `item` applied to run `run`: each of its switches back to the run's own (or the other items'). Answers the switches restored. */
    restore(run: string, item: string): string[] {
        const list = this.runs.get(run) ?? [];
        const mine = list.find((a) => a.item === item);
        if (!mine) { return []; }
        const rest = list.filter((a) => a.item !== item);
        if (rest.length) { this.runs.set(run, rest); } else { this.runs.delete(run); }
        const restored: string[] = [];
        for (const { path } of settingSwitches(mine.settings)) {
            const applier = this.appliers.get(path);
            if (!applier) { continue; }
            applier.restore(run, this.value(run, path));
            restored.push(path);
        }
        return restored;
    }

    /** Run `run`'s override of switch `path`: the value of the item applied last that sets it; undefined when none. */
    value(run: string, path: string): unknown {
        const list = this.runs.get(run) ?? [];
        for (let i = list.length - 1; i >= 0; i--) {
            const v = switchValue(list[i].settings, path);
            if (v !== undefined) { return v; }
        }
        return undefined;
    }

    /** The overrides active in run `run`, in the order applied. */
    active(run: string): readonly ActiveProcessSettings[] { return this.runs.get(run) ?? []; }

    /** Forget every override (tests). */
    clear(): void { this.runs.clear(); }
}

/** The window's runtime. */
export const processSettingsRuntime = new ProcessSettingsRuntime();
