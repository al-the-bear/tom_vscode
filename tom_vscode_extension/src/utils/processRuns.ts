/**
 * Runs of a quest — its lanes (vscimpb29, release_cycles 02b_rcy1b).
 *
 * A run is a lane with no state of its own: where a process is, is kept in its todo's `processes` entry
 * (managers/todoProcessPositions.ts), whose `run` names the lane its items go to; several todos' processes may run in
 * one lane. A lane is there while a todo's process, a session (`<session>@<run>`) or a queue setting names it, or it
 * was created in the window (managers/processStateStore.ts). The `default` run is always there and cannot be deleted.
 * It runs no process: a process runs in a lane of its own ({@link DEFAULT_RUN_NO_PROCESS}).
 *
 * Every run is its own queue lane (utils/queueLanes.ts): its queue, its queue
 * settings, its sessions (`<session>@<run>`) and its role. Every quest has the
 * **standard runs** {@link STANDARD_RUNS} — `default`, `planning`,
 * `quest-keeper` and `quest-master` — which the quest's window creates as lanes
 * when one is missing ({@link STANDARD_RUN_LANES}); the name rule refuses them
 * as new names and they cannot be deleted. The prefix `rel-` is reserved for a
 * release's lane, `rel-<product>-<major>_<minor>_<patch>`
 * ({@link releaseRunName}), which only the release start creates.
 *
 * Pure name rules, no fs.
 */

/** The run every quest has. */
export const DEFAULT_RUN = 'default';

/** Why the `default` run refuses a process. */
export const DEFAULT_RUN_NO_PROCESS = 'the run "default" runs no process: create a new run to run a process';

/** Whether writing `process` as the top of `run` is refused (the `default` run holds no process). */
export function defaultRunRefusesProcess(run: string, process: string | undefined): boolean {
    return normalizeRun(run) === DEFAULT_RUN && !!process;
}

/** A run name: letters, digits, `_` and `-`, starting with a letter or digit; no dot (it is part of a file name). */
export const RUN_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** The standard runs of every quest (release_cycles part-cex-rework § 1). */
export const STANDARD_RUNS: readonly string[] = [DEFAULT_RUN, 'planning', 'quest-keeper', 'quest-master'];

/** Whether `run` is a standard run. */
export function isStandardRun(run: string): boolean {
    return STANDARD_RUNS.includes(normalizeRun(run));
}

/** A standard run's lane as the quest's window creates it: its role and its default session. */
export interface StandardRunLane {
    run: string;
    /** The run's default role (a folder of `_ai/roles/`). */
    role: string;
    /** The run's default session `default@<run>`: its lifetime and the session it is based on. */
    session: { mode: 'continue' | 'per-prompt'; basedOn?: string };
    /** Hidden in the Prompt Queue editor and the Runs list by default. */
    hidden: boolean;
}

/** The standard runs besides `default`, created when missing: their role, default session and visibility. */
export const STANDARD_RUN_LANES: readonly StandardRunLane[] = [
    // The informed session first: the other two are based on it.
    { run: 'quest-keeper', role: 'quest_keeper', session: { mode: 'continue' }, hidden: true },
    { run: 'planning', role: 'todo_planner', session: { mode: 'per-prompt', basedOn: 'default@quest-keeper' }, hidden: true },
    { run: 'quest-master', role: 'quest_master', session: { mode: 'continue', basedOn: 'default@quest-keeper' }, hidden: true },
];

/** Whether a run is hidden when its settings do not say: the standard runs but `default`. */
export function hiddenByDefault(run: string): boolean {
    return STANDARD_RUN_LANES.some((l) => l.run === normalizeRun(run) && l.hidden);
}

/** Whether a run is hidden: release lanes never; else its settings' `hidden`, else {@link hiddenByDefault}. */
export function isRunHidden(run: string, hidden: boolean | undefined): boolean {
    if (isReleaseRun(run)) { return false; }
    return hidden ?? hiddenByDefault(run);
}

/** The prefix reserved for release lanes. */
export const RELEASE_RUN_PREFIX = 'rel-';

const RELEASE_RUN = /^rel-([a-z][a-z0-9_]*)-(\d+)_(\d+)_(\d+)$/;

/** Whether `run` is a release lane (`rel-…`). */
export function isReleaseRun(run: string): boolean {
    return normalizeRun(run).startsWith(RELEASE_RUN_PREFIX);
}

/**
 * The coordinating role whose message and event items run in `run` (vscode_extension 09_cex1): a release lane's
 * `release_master`, the `quest-master` run's `quest_master`; none elsewhere. A message item queued without a role of
 * its own takes it, so a release lane's event item never runs as the role of the process step that lane is at.
 */
export function coordinatorRoleOfRun(run: string): 'release_master' | 'quest_master' | undefined {
    if (isReleaseRun(run)) { return 'release_master'; }
    return normalizeRun(run) === 'quest-master' ? 'quest_master' : undefined;
}

/**
 * The lane of the release `version` (`<major>.<minor>.<patch>`) of `product`: `rel-<product>-<major>_<minor>_<patch>`
 * (run names have no dots). Throws for a product id or version that does not fit.
 */
export function releaseRunName(product: string, version: string): string {
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
    if (!/^[a-z][a-z0-9_]*$/.test(product) || !m) {
        throw new Error(`no release lane for ${product}@${version}: a product id and a version <major>.<minor>.<patch>`);
    }
    const name = `${RELEASE_RUN_PREFIX}${product}-${m[1]}_${m[2]}_${m[3]}`;
    if (!RUN_NAME.test(name)) { throw new Error(`the release lane "${name}" is longer than a run name may be`); }
    return name;
}

/** The release a lane is for, or undefined when `run` is no release lane: the inverse of {@link releaseRunName}. */
export function parseReleaseRunName(run: string): { product: string; version: string } | undefined {
    const m = RELEASE_RUN.exec(run);
    return m ? { product: m[1], version: `${m[2]}.${m[3]}.${m[4]}` } : undefined;
}

/**
 * Why `name` cannot name a new run, or null when it can. The standard runs are refused (every quest has them), and
 * the prefix `rel-` unless the release start creates the lane (`releaseStart`), and then only in its own form.
 */
export function runNameError(name: string, opts: { releaseStart?: boolean } = {}): string | null {
    if (!RUN_NAME.test(name)) {
        return `"${name}" is no run name: letters, digits, "_" and "-", starting with a letter or digit, at most 64 characters`;
    }
    if (isStandardRun(name)) { return `"${name}" is a standard run: every quest has it already`; }
    if (name.startsWith(RELEASE_RUN_PREFIX)) {
        if (!opts.releaseStart) { return `the prefix "${RELEASE_RUN_PREFIX}" is reserved for release lanes, which only the release start (tomAi_startRelease) creates`; }
        if (!parseReleaseRunName(name)) { return `"${name}" is no release lane: rel-<product>-<major>_<minor>_<patch>`; }
    }
    return null;
}

/**
 * Why a process may not run in lane `run`, or null when it may (tomAi_startProcess, 02b_rcy1c): `default` runs no
 * process, a lane named `rel-…` is only the release start's (in its own form), and the name must be a run name. A
 * standard lane other than `default` (`planning`, `quest-keeper`, `quest-master`) may run one.
 */
export function processLaneError(run: string, opts: { releaseStart?: boolean } = {}): string | null {
    if (normalizeRun(run) === DEFAULT_RUN) { return DEFAULT_RUN_NO_PROCESS; }
    if (!RUN_NAME.test(run)) {
        return `"${run}" is no lane name: letters, digits, "_" and "-", starting with a letter or digit, at most 64 characters`;
    }
    if (run.startsWith(RELEASE_RUN_PREFIX)) {
        if (!opts.releaseStart) { return `the lane "${run}" is a release lane: only the release start (tomAi_startRelease) runs a process there`; }
        if (!parseReleaseRunName(run)) { return `"${run}" is no release lane: rel-<product>-<major>_<minor>_<patch>`; }
    }
    return null;
}

/** `run` as a run to read or write: an empty one is `default`. */
export function normalizeRun(run: string | undefined | null): string {
    const r = (run ?? '').trim();
    return r ? r : DEFAULT_RUN;
}
