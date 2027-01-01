/**
 * The standard runs' lanes (02_cex1): a quest's window creates `planning`, `quest-keeper` and `quest-master`
 * (utils/processRuns.ts STANDARD_RUN_LANES) when one is missing at start — its queue settings with its role, and its
 * default session `default@<run>` with its lifetime and base:
 *
 * | Run | Role | Default session |
 * | --- | --- | --- |
 * | `quest-keeper` | `quest_keeper` | `default@quest-keeper`, continue (the informed session) |
 * | `planning` | `todo_planner` | `default@planning`, per-prompt, based on `default@quest-keeper` |
 * | `quest-master` | `quest_master` | `default@quest-master`, continue (a normal session) |
 *
 * A `default@quest-master` still based on `default@quest-keeper` (the former default, FORMER_STANDARD_SESSION_BASES)
 * loses that base at the next start; its conversation stays, and a base the user set to another session is kept.
 *
 * A role that does not exist yet (`_ai/roles/<role>/`) is not written; a later start writes it while the lane's role
 * is still the default one. The three are hidden unless their settings say otherwise (isRunHidden).
 *
 * They send by themselves ({@link STANDARD_LANE_SEND}): Auto-Start on, so they send after every window start, and
 * Auto-Pause off, so an empty lane does not pause and a read-in or a heartbeat queued later is sent. Hidden, nobody
 * would start them by hand, and the items based on the informed session would wait for its read-in forever. Applied
 * once per lane (a lane made before gets them at the next start, marked `standard-lane-defaults`); a later change is
 * the user's and is kept.
 *
 * Each gets explicit work type values (05_cex1, utils/workType.ts): its queued prompts its category's default process
 * (the process named like the category: `planning`, `quest-keeper`, `quest-master`), else `none`; its todos and chat
 * prompts `none`. A lane that has no work type yet (made before it existed) gets them at the next start.
 *
 * vscode-free: the queue settings, the roles and the sessions come through {@link StandardLaneDeps}.
 */

import { DEFAULT_RUN_ROLE } from '../utils/runQueueSettings';
import { FORMER_STANDARD_SESSION_BASES, STANDARD_RUN_LANES } from '../utils/processRuns';
import { runDefaultSession } from '../utils/runSessions';
import { standardRunWorkType, type WorkTypeSettings } from '../utils/workType';

/** The send defaults of a standard lane (see the module comment). */
export const STANDARD_LANE_SEND = Object.freeze({ autoStart: true, autoSend: true, autoPause: false, standardLaneDefaults: true });

/** What a start writes into a lane's settings. */
export type StandardLanePatch = { defaultRole?: string; workType?: WorkTypeSettings } & Partial<typeof STANDARD_LANE_SEND>;

/** What creating the lanes reads and writes. */
export interface StandardLaneDeps {
    /** Whether `run` has queue settings of its own. */
    hasRunSettings(run: string): boolean;
    /** The run's default role as its settings say. */
    runRole(run: string): string | undefined;
    /** Write settings of `run` (creating its entry). */
    setRunSettings(run: string, patch: StandardLanePatch): void;
    /** Whether the lane got its send defaults already ({@link STANDARD_LANE_SEND}). */
    laneDefaultsApplied?(run: string): boolean;
    /** The run's work type as its settings say (undefined: none set). */
    runWorkType?(run: string): WorkTypeSettings | undefined;
    /** The default process of a process category (the process named like it), if there is one. */
    defaultProcessOf?(category: string): string | undefined;
    /** Whether a role folder `_ai/roles/<role>/` exists. */
    roleExists(role: string): boolean;
    sessionExists(name: string): boolean;
    createSession(name: string, opts: { mode: 'continue' | 'per-prompt'; basedOn?: string }): { ok: boolean; error?: string };
    /** The session `name` is based on, if any. */
    sessionBase?(name: string): string | undefined;
    /** Take session `name`'s base away (its conversation stays). */
    dropSessionBase?(name: string): void;
}

/** What a start created. */
export interface StandardLanesResult {
    /** Runs whose queue settings were created. */
    lanes: string[];
    /** Runs whose role was written. */
    roles: string[];
    sessions: string[];
    /** Runs whose work type was written. */
    workTypes: string[];
    /** Runs that got their send defaults now. */
    sendDefaults: string[];
    /** Default sessions whose former default base was taken away now (FORMER_STANDARD_SESSION_BASES). */
    unbased: string[];
    errors: string[];
}

/** Create what is missing of the standard runs' lanes. Safe to repeat: nothing there is changed but a default role and a missing work type. */
export function ensureStandardRunLanes(deps: StandardLaneDeps): StandardLanesResult {
    const out: StandardLanesResult = { lanes: [], roles: [], sessions: [], workTypes: [], sendDefaults: [], unbased: [], errors: [] };
    const workType = (run: string): WorkTypeSettings => standardRunWorkType(run, (c) => deps.defaultProcessOf?.(c));
    for (const lane of STANDARD_RUN_LANES) {
        const roleThere = deps.roleExists(lane.role);
        if (!deps.hasRunSettings(lane.run)) {
            deps.setRunSettings(lane.run, { ...(roleThere ? { defaultRole: lane.role } : {}), workType: workType(lane.run), ...STANDARD_LANE_SEND });
            out.lanes.push(lane.run);
            out.workTypes.push(lane.run);
            out.sendDefaults.push(lane.run);
            if (roleThere) { out.roles.push(lane.run); }
        } else if (deps.runWorkType && !deps.runWorkType(lane.run)) {
            // A lane made before the work type existed.
            deps.setRunSettings(lane.run, { workType: workType(lane.run) });
            out.workTypes.push(lane.run);
        }
        // A lane made before the send defaults existed gets them once.
        if (!out.lanes.includes(lane.run) && deps.laneDefaultsApplied && !deps.laneDefaultsApplied(lane.run)) {
            deps.setRunSettings(lane.run, { ...STANDARD_LANE_SEND });
            out.sendDefaults.push(lane.run);
        }
        // A lane created now has its role already; an older one gets it once the role exists.
        if (!out.lanes.includes(lane.run) && roleThere && [undefined, '', DEFAULT_RUN_ROLE].includes(deps.runRole(lane.run))) {
            // The role came after the lane (its todo created it later).
            deps.setRunSettings(lane.run, { defaultRole: lane.role });
            out.roles.push(lane.run);
        }
        const session = runDefaultSession(lane.run);
        if (!deps.sessionExists(session)) {
            const made = deps.createSession(session, { mode: lane.session.mode, ...(lane.session.basedOn ? { basedOn: lane.session.basedOn } : {}) });
            if (made.ok) { out.sessions.push(session); } else { out.errors.push(`${session}: ${made.error ?? 'not created'}`); }
        } else {
            // A session an earlier default based on another one loses that base; a base the user chose stays.
            const former = FORMER_STANDARD_SESSION_BASES[lane.run];
            if (former && former !== lane.session.basedOn && deps.sessionBase?.(session) === former && deps.dropSessionBase) {
                deps.dropSessionBase(session);
                out.unbased.push(session);
            }
        }
    }
    return out;
}
