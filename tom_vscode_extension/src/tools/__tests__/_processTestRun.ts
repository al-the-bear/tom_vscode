/**
 * Process tests work in a run of their own: the `default` run runs no process
 * (vscimpb122), so a test that starts one selects (or creates) a run first.
 */
import assert from 'node:assert/strict';
import * as path from 'path';

import type { ProcessStateStore } from '../../managers/processStateStore.js';
import { EMPTY_PROCESS_STATE, type ProcessState } from '../../utils/processDefinition.js';
import { ProcessRepository } from '../../utils/processRepository.js';
import { normalizeRun } from '../../utils/processRuns.js';

/** The run the process tests work in unless they name another. */
export const TEST_RUN = 't';

/** Make `run` the window's run (created with no process when the quest has none of that name). */
export function useRun(store: ProcessStateStore, run: string = TEST_RUN): void {
    if (store.currentRun === run) { return; }
    const r = store.runs().some((x) => x.run === run) ? store.selectRun(run) : store.createRun(run, undefined, 'user');
    assert.equal(r.ok, true, JSON.stringify(r));
}

/**
 * A `default` lane that still shows a process from before the migration (vscimpb122): a todo carrying the process
 * with no lane of its own, as such a quest has it, then read by the store. For tests that compare the window's
 * `default` with a run.
 */
export function seedLegacyDefault(store: ProcessStateStore, workspace: string, quest: string, position: { process: string; phase?: string; step?: string }): void {
    const repo = new ProcessRepository(path.join(workspace, '_ai', 'processes'), path.join(workspace, '_ai', 'quests'));
    const def = repo.definitions().get(position.process);
    const phase = position.phase ?? def?.phases[0]?.id ?? '';
    const step = position.step ?? def?.phases.find((p) => p.id === phase)?.steps[0]?.id ?? '';
    positions().createProcessTodo(quest, { process: position.process, lane: 'default', levels: [{ ...EMPTY_PROCESS_STATE, process: position.process, phase, step }], now: new Date(), at: '2026-12-09' });
    store.reload();
}

/**
 * Where lane `run` of `quest` is: the top level of the position of the todo process it shows (the last moved one;
 * the empty state when no todo's process runs in it) — what a run's state file held before processes ran on todos.
 */
export function laneState(quest: string, run: string): ProcessState {
    const r = positions().listTodoProcesses(quest).find((x) => x.run === normalizeRun(run));
    return r ? r.levels[r.levels.length - 1] : { ...EMPTY_PROCESS_STATE };
}

/** The todo-entry positions, required when first used: they pull in the todo manager, which needs the vscode stub. */
function positions(): typeof import('../../managers/todoProcessPositions.js') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('../../managers/todoProcessPositions.js') as typeof import('../../managers/todoProcessPositions.js');
}

/** Lane `run`'s whole stack (bottom first), from the todo process it shows; one empty level without one. */
export function laneStack(quest: string, run: string): ProcessState[] {
    const r = positions().listTodoProcesses(quest).find((x) => x.run === normalizeRun(run));
    return r ? r.levels : [{ ...EMPTY_PROCESS_STATE }];
}

/** Lane `run`'s position as its todo's entry writes it (YAML, every level as a state file held it). */
export function laneEntryYaml(quest: string, run: string): string {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { stringify } = require('yaml') as typeof import('yaml');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { positionToYaml } = require('../../utils/processStateYaml.js') as typeof import('../../utils/processStateYaml.js');
    return stringify(positionToYaml(laneStack(quest, run)));
}

/** Clear every todo process in lane `run` (their todos carry them no more): the lane may be deleted then. */
export function clearLane(store: ProcessStateStore, run: string): void {
    for (let guard = 0; guard < 50 && positions().listTodoProcesses(store.activeQuest).some((x) => x.run === normalizeRun(run)); guard++) {
        const r = store.withRun(run, () => store.apply({ process: '' }, 'user'));
        assert.equal((r as { ok: boolean }).ok, true, JSON.stringify(r));
    }
}

/** Delete the lanes `runs` with whatever todo processes run in them. */
export function deleteLanes(store: ProcessStateStore, runs: readonly string[]): void {
    for (const run of runs) { clearLane(store, run); }
    const r = store.deleteRuns(runs);
    assert.equal(r.ok, true, JSON.stringify(r));
}
