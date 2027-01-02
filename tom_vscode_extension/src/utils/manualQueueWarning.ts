/**
 * The warnings on manual queuing (collab_execution 02_cex2, caf IDEA-7): queuing by hand into
 *
 * - the `planning` run;
 * - a release run (`rel-…`) while its process item runs;
 * - a run that follows another process, with a process of its own;
 * - a group or todo of a release phase todo that runs (its release queued it in its lane; queued by hand it runs
 *   beside the release's own walk),
 *
 * is asked first — **Queue anyway** / **Cancel** in the panels, `confirmNeeded` from the queue tools (they queue only
 * with `confirm: true`). No warning for: the extension's own items and unattended timers (`origin`), a release run's
 * own items (queued from that run, or by its `release_master`), a `planning` item's own items (queued from
 * `planning`), messages and event items to the `quest-master` run or to a release run's `release_master`.
 *
 * What only later parts know — whether a release run's process item runs, which process a run follows, which
 * running release phase todo holds a todo ({@link runningReleasePhaseOf} over the todo files) — comes through
 * {@link QueueWarningHooks}; unset, those warnings never fire. Pure.
 */

import { isReleaseRun, normalizeRun } from './processRuns';

/** Who queues: by hand (a panel, an agent's tool call), the extension itself, or an unattended timer. */
export type QueueOrigin = 'manual' | 'extension' | 'timer';

/** One queuing to judge. */
export interface QueueWarningInput {
    /** The quest the item goes to (another quest's for tomAi_sendItemToQuest); undefined: this window's. */
    quest?: string;
    /** The run (lane) it goes to. */
    run: string;
    origin: QueueOrigin;
    /** The run of the queue item whose turn queues it, if any. */
    fromRun?: string;
    /** The role the queuing turn runs as, if known (`release_master` exempts its release run). */
    fromRole?: string;
    /** A message or event item (to `quest-master` or a release run's `release_master`). */
    message?: boolean;
    /** The role the item runs as (`release_master` for a release run's master). */
    role?: string;
    /** The process the item runs (a process queued into the run), if any. */
    process?: string;
    /** The todos and groups it runs (ids of `quest`), for the release phase warning. */
    todos?: string[];
}

/** What later parts fill in. */
export interface QueueWarningHooks {
    /** Whether release run `run` of `quest` has its process item running. */
    releaseRunBusy?(quest: string | undefined, run: string): boolean;
    /** The process run `run` of `quest` follows, if any. */
    runProcess?(quest: string | undefined, run: string): string | undefined;
    /** The running release phase todo that holds todo `todoId` of `quest` (directly or through its groups), if any. */
    runningReleasePhase?(quest: string | undefined, todoId: string): { phaseTodo: string; release?: string } | undefined;
}

/** A warning: its code and the sentence the panels and tools show. */
export interface QueueWarning {
    /** `crossQuestQueued` (xqref1): another quest's item already covers it — services/crossQuestTodosLive.ts, not this module's rule. */
    code: 'planningRun' | 'releaseRunBusy' | 'otherProcessRun' | 'releasePhaseRunning' | 'crossQuestQueued';
    message: string;
}

/** The role of a release run's master. */
export const RELEASE_MASTER_ROLE = 'release_master';

/** The warning queuing `input` gets, or undefined when it queues without one. */
export function manualQueueWarning(input: QueueWarningInput, hooks: QueueWarningHooks = {}): QueueWarning | undefined {
    if (input.origin !== 'manual') { return undefined; }
    const run = normalizeRun(input.run);
    const fromRun = input.fromRun === undefined ? undefined : normalizeRun(input.fromRun);
    // Messages and event items to the coordinating places.
    if (input.message && (run === 'quest-master' || (isReleaseRun(run) && input.role === RELEASE_MASTER_ROLE))) { return undefined; }
    // A run's own items: queued from that run (a planning item's, a release run's process item's), or by its release master.
    if (fromRun === run && (run === 'planning' || isReleaseRun(run))) { return undefined; }
    if (isReleaseRun(run) && input.fromRole === RELEASE_MASTER_ROLE) { return undefined; }
    if (run === 'planning') {
        return { code: 'planningRun', message: 'The run "planning" takes planning items from a coordinator; work queued there by hand runs beside them.' };
    }
    if (isReleaseRun(run) && hooks.releaseRunBusy?.(input.quest, run)) {
        return { code: 'releaseRunBusy', message: `The release run "${run}" is running its process item; an item queued there by hand runs inside the release.` };
    }
    // A group of a running release phase todo, queued by hand outside its release (02_cex2, 10_cex3).
    if (!isReleaseRun(fromRun ?? '') && input.fromRole !== RELEASE_MASTER_ROLE) {
        for (const id of input.todos ?? []) {
            const held = hooks.runningReleasePhase?.(input.quest, id);
            if (held) {
                return {
                    code: 'releasePhaseRunning',
                    message: `${id} belongs to the release phase todo ${held.phaseTodo}${held.release ? ` of ${held.release}` : ''}, which runs: queued by hand it runs beside the release's own work.`,
                };
            }
        }
    }
    if (input.process) {
        const follows = hooks.runProcess?.(input.quest, run);
        if (follows && follows !== input.process) {
            return { code: 'otherProcessRun', message: `The run "${run}" follows the process "${follows}"; queuing the process "${input.process}" there runs it beside that one.` };
        }
    }
    return undefined;
}

/** A todo as {@link runningReleasePhaseOf} reads it. */
export interface ReleasePhaseLookupTodo {
    groupKind?: string;
    status?: string;
    release?: string;
    /** The groups it is a member of (ids of the same quest). */
    partOf: readonly string[];
}

/**
 * The running release phase todo (`group_kind: release_phase`, status `in-progress`: its release queued it) that holds
 * `todoId`, walking its `part_of` chain up (a group inside a group inside the phase); undefined when none does.
 */
export function runningReleasePhaseOf(todoId: string, lookup: (id: string) => ReleasePhaseLookupTodo | undefined): { phaseTodo: string; release?: string } | undefined {
    const seen = new Set<string>();
    const stack = [...(lookup(todoId)?.partOf ?? [])];
    while (stack.length) {
        const id = stack.pop()!;
        if (seen.has(id)) { continue; }
        seen.add(id);
        const t = lookup(id);
        if (!t) { continue; }
        if (t.groupKind === 'release_phase') {
            if (t.status === 'in-progress') { return { phaseTodo: id, ...(t.release ? { release: t.release } : {}) }; }
            continue;
        }
        stack.push(...t.partOf);
    }
    return undefined;
}
