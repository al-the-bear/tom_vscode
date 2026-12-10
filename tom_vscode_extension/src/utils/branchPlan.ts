/**
 * Which branch a queued unit works on (collab_execution 06_cex3; the revisioning mode: utils/revisioningMode.ts; the
 * branches: services/branches.ts). Pure.
 *
 * - **A release branch** (`releasebranch-strict`, `releasebranch-free`): every unit of the release works on the release
 *   branch `release/<version>` directly; it does not end with the unit, so no merge todo or item is appended — the
 *   release run's process merges it into its line branch once, at the release step.
 * - **A unit branch** ends with its unit (the kinds `group-todo/<id>` and `todo/<id>` the later modes `groupbranch`
 *   and `todobranch` add; a test's fixture kind today): a group on it gets a merge todo as its last member, a single
 *   todo a merge item after it. They come from the unit-branch planners ({@link registerUnitBranchPlanner}), asked
 *   before the release branch.
 * - **main**: no branch.
 *
 * Also: the run's `branches.autoMerge` ({@link effectiveAutoMerge}), the merge todo's record and the merge item's text,
 * the built-in chat variable `branchWorktrees`, and the system aspect `branches`.
 */

import type { ResolvedRevisioningMode } from './revisioningMode';

/** The chat variable naming where a unit's work goes: JSON, repository → absolute worktree path. */
export const BRANCH_WORKTREES_VARIABLE = 'branchWorktrees';

/** The system aspect set at item level on every item that runs on a branch, with its one choice. */
export const BRANCHES_ASPECT = 'branches';
export const BRANCHES_ASPECT_CHOICE = 'on';

/** The process setting switch of the automatic merge todo or item. */
export const AUTO_MERGE_SWITCH = 'branches.autoMerge';

/** The role a merge todo or item runs as. */
export const MERGE_ROLE = 'release_engineer';

/** The tag a merge todo carries. */
export const MERGE_TODO_TAG = 'merge';

/** The unit a branch is planned for. */
export interface PlannedUnit {
    kind: 'todo' | 'group' | 'prompt';
    quest: string;
    /** The todo or group (none for a prompt). */
    id?: string;
}

/** The branch a unit works on. */
export interface BranchPlan {
    /** A branch kind of the branch service (`release`, later `group-todo`, `todo`). */
    kind: string;
    /** The id in the branch name: the release's version, the unit's todo id. */
    id: string;
    /** The release, `<product>@<version>`, when the branch is a release's. */
    release?: string;
    /** Whether the branch ends with its unit: merged by the merge todo or item appended to the unit. */
    endsWithUnit: boolean;
    /** The repositories (repos.yaml paths); undefined: the release's own. */
    repositories?: string[];
    /** The branch it is cut from and merged into; undefined: the release's base tag / the followed branch. */
    into?: string;
}

/** A planner of unit branches (a later mode, a test's fixture kind): the plan, or undefined when it has none. */
export type UnitBranchPlanner = (unit: PlannedUnit, mode: ResolvedRevisioningMode) => BranchPlan | undefined;

const planners: UnitBranchPlanner[] = [];

/** Register a unit-branch planner, asked before the release branch; answers the unregister function. */
export function registerUnitBranchPlanner(planner: UnitBranchPlanner): () => void {
    planners.push(planner);
    return () => { const i = planners.indexOf(planner); if (i >= 0) { planners.splice(i, 1); } };
}

/** The branch `unit` works on in `mode`; undefined: on the main clones (mode `main`, or no release to branch). */
export function planBranch(unit: PlannedUnit, mode: ResolvedRevisioningMode): BranchPlan | undefined {
    for (const planner of planners) {
        const plan = planner(unit, mode);
        if (plan) { return plan; }
    }
    if ((mode.mode === 'releasebranch-strict' || mode.mode === 'releasebranch-free') && mode.release) {
        const product = mode.release.product;
        return { kind: 'release', id: mode.release.version, ...(product ? { release: `${product}@${mode.release.version}` } : {}), endsWithUnit: false };
    }
    return undefined;
}

/** The branch's name: `<kind>/<id>`. */
export function planBranchName(plan: Pick<BranchPlan, 'kind' | 'id'>): string {
    return `${plan.kind}/${plan.id}`;
}

/** Whether the automatic merge is on for a run: a running process's override, else the run's setting, else on. */
export function effectiveAutoMerge(override: unknown, runSetting: boolean | undefined): boolean {
    if (typeof override === 'boolean') { return override; }
    return runSetting ?? true;
}

/** Whether a merge todo or item is appended for `plan` with the automatic merge `autoMerge`. */
export function needsMergeStep(plan: BranchPlan | undefined, autoMerge: boolean): plan is BranchPlan {
    return !!plan && plan.endsWithUnit && autoMerge;
}

/** The instructions of a merge (todo or item): each repository's branch merged, then removed. */
export function mergeInstructions(plan: BranchPlan, worktrees: Readonly<Record<string, string>>): string {
    const branch = planBranchName(plan);
    const repos = Object.keys(worktrees);
    return [
        `Merge the branch \`${branch}\` of ${repos.length ? repos.map((r) => `\`${r}\``).join(', ') : 'its repositories'} into the branch it was cut from, now that its work is done and reviewed.`,
        '',
        ...repos.map((r) => `- \`${r}\` (worktree \`${worktrees[r]}\`): \`tomAi_mergeBranch {repository: "${r}", branch: "${branch}"}\`.`),
        '',
        'Call tomAi_mergeBranch again after every step it answers (conflicts resolved and committed, the tests run on the merged state) until it answers `merged`; a refusal (the review not passed, uncommitted changes) is reported, not worked around.',
        `Then remove the branch with \`tomAi_removeBranch\` per repository. Never force, stash, reset or clean.`,
    ].join('\n');
}

/** The merge todo of a group on a unit branch: its last member, after its review todo. */
export function mergeTodoRecord(plan: BranchPlan, groupId: string, worktrees: Readonly<Record<string, string>>, id: string): Record<string, unknown> {
    const branch = planBranchName(plan);
    return {
        id,
        title: `Merge ${branch} of the group ${groupId}`,
        description: `${mergeInstructions(plan, worktrees)}\n\nDONE WHEN every repository's branch is merged (tomAi_mergeBranch answered merged) and removed.`,
        status: 'not-started',
        priority: 'medium',
        tags: [MERGE_TODO_TAG, mergeBranchTag(branch)],
        role: MERGE_ROLE,
    };
}

/** The tag naming the branch a merge todo merges (the todo schema has no field for it). */
export function mergeBranchTag(branch: string): string {
    return `merge-branch:${branch}`;
}

/** Whether `todo` is the merge todo of `branch`. */
export function isMergeTodoOf(todo: { tags?: unknown } | undefined, branch: string): boolean {
    return !!todo && Array.isArray(todo.tags) && todo.tags.includes(MERGE_TODO_TAG) && todo.tags.includes(mergeBranchTag(branch));
}

/** The merge item's text for a single todo on a unit branch. */
export function mergeItemText(plan: BranchPlan, todoId: string, worktrees: Readonly<Record<string, string>>): string {
    return `The todo \`${todoId}\` has ended on its branch.\n\n${mergeInstructions(plan, worktrees)}`;
}

/** What an item's start did about branches (persisted as `branch-work`). */
export interface BranchWork {
    /** The unit it was done for (`todo:<id>`, `group:<id>`, `prompt`); a walk does it again for each todo. */
    preparedFor: string;
    plan?: Pick<BranchPlan, 'kind' | 'id' | 'release' | 'endsWithUnit'>;
    /** Repository → absolute worktree path. */
    worktrees?: Record<string, string>;
    /** The merge item queued after the item (a single todo on a unit branch). */
    mergeItem?: string;
    /** The merge todo appended to the group (a group on a unit branch). */
    mergeTodo?: string;
}

/** The key of a unit in {@link BranchWork.preparedFor}. */
export function unitKey(unit: PlannedUnit): string {
    return unit.kind === 'prompt' ? 'prompt' : `${unit.kind}:${unit.id}`;
}

/** A persisted `branch-work` read back; undefined when it is no object with `preparedFor`. */
export function parseBranchWork(raw: unknown): BranchWork | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return undefined; }
    const r = raw as Record<string, unknown>;
    if (typeof r.preparedFor !== 'string') { return undefined; }
    const out: BranchWork = { preparedFor: r.preparedFor };
    const p = r.plan as Record<string, unknown> | undefined;
    if (p && typeof p.kind === 'string' && typeof p.id === 'string') {
        out.plan = { kind: p.kind, id: p.id, endsWithUnit: p.endsWithUnit === true, ...(typeof p.release === 'string' ? { release: p.release } : {}) };
    }
    if (r.worktrees && typeof r.worktrees === 'object' && !Array.isArray(r.worktrees)) {
        out.worktrees = Object.fromEntries(Object.entries(r.worktrees as Record<string, unknown>).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
    }
    if (typeof r.mergeItem === 'string') { out.mergeItem = r.mergeItem; }
    if (typeof r.mergeTodo === 'string') { out.mergeTodo = r.mergeTodo; }
    return out;
}

