/**
 * The queue's branches (collab_execution 06_cex3; the plan: utils/branchPlan.ts; the branches: services/branches.ts):
 * how the queue has a unit's branches and worktrees made before its first prompt.
 *
 * The queue asks the registered {@link BranchCreator}: the branch tools register the live one at activation
 * (tools/branch-tools.ts `liveQueueBranchCreator`), a test its fake. Without one a unit that needs branches stops
 * before it starts. vscode-free.
 */

import type { BranchPlan, PlannedUnit } from '../utils/branchPlan';
import { InvalidWorkTypeError } from './workTypeStart';

/** A unit whose branches could not be made: it stops before it starts, without a retry (the same start would fail again). */
export class BranchesError extends InvalidWorkTypeError {
    constructor(message: string) {
        super(message);
        this.name = 'BranchesError';
    }
}

/** What was made for a unit: the worktree of each repository, and the repositories refused. */
export interface CreatedBranches {
    /** Repository (repos.yaml path) → absolute worktree path. */
    worktrees: Record<string, string>;
    refused: Array<{ repository: string; code: string; error: string }>;
}

/** Make (or reuse) the branches of `plan` for `unit`, queued in run `run`. */
export type BranchCreator = (plan: BranchPlan, unit: PlannedUnit, run: string) => Promise<CreatedBranches>;

let creator: BranchCreator | undefined;

/** Register the creator; undefined unregisters. */
export function setQueueBranchCreator(c: BranchCreator | undefined): void {
    creator = c;
}

/** The registered creator; undefined before activation registered one. */
export function queueBranchCreator(): BranchCreator | undefined {
    return creator;
}
