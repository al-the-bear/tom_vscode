/**
 * The standard runs' lanes (02_cex1): a quest's window creates `planning`, `quest-keeper` and `quest-master`
 * (utils/processRuns.ts STANDARD_RUN_LANES) when one is missing at start — its queue settings with its role, and its
 * default session `default@<run>` with its lifetime and base:
 *
 * | Run | Role | Default session |
 * | --- | --- | --- |
 * | `quest-keeper` | `quest_keeper` | `default@quest-keeper`, continue (the informed session) |
 * | `planning` | `todo_planner` | `default@planning`, per-prompt, based on `default@quest-keeper` |
 * | `quest-master` | `quest_master` | `default@quest-master`, continue, based on `default@quest-keeper` |
 *
 * A role that does not exist yet (`_ai/roles/<role>/`) is not written; a later start writes it while the lane's role
 * is still the default one. The three are hidden unless their settings say otherwise (isRunHidden).
 *
 * vscode-free: the queue settings, the roles and the sessions come through {@link StandardLaneDeps}.
 */

import { DEFAULT_RUN_ROLE } from '../utils/runQueueSettings';
import { STANDARD_RUN_LANES } from '../utils/processRuns';
import { runDefaultSession } from '../utils/runSessions';

/** What creating the lanes reads and writes. */
export interface StandardLaneDeps {
    /** Whether `run` has queue settings of its own. */
    hasRunSettings(run: string): boolean;
    /** The run's default role as its settings say. */
    runRole(run: string): string | undefined;
    /** Write settings of `run` (creating its entry). */
    setRunSettings(run: string, patch: { defaultRole?: string }): void;
    /** Whether a role folder `_ai/roles/<role>/` exists. */
    roleExists(role: string): boolean;
    sessionExists(name: string): boolean;
    createSession(name: string, opts: { mode: 'continue' | 'per-prompt'; basedOn?: string }): { ok: boolean; error?: string };
}

/** What a start created. */
export interface StandardLanesResult {
    /** Runs whose queue settings were created. */
    lanes: string[];
    /** Runs whose role was written. */
    roles: string[];
    sessions: string[];
    errors: string[];
}

/** Create what is missing of the standard runs' lanes. Safe to repeat: nothing there is changed but a default role. */
export function ensureStandardRunLanes(deps: StandardLaneDeps): StandardLanesResult {
    const out: StandardLanesResult = { lanes: [], roles: [], sessions: [], errors: [] };
    for (const lane of STANDARD_RUN_LANES) {
        const roleThere = deps.roleExists(lane.role);
        if (!deps.hasRunSettings(lane.run)) {
            deps.setRunSettings(lane.run, roleThere ? { defaultRole: lane.role } : {});
            out.lanes.push(lane.run);
            if (roleThere) { out.roles.push(lane.run); }
        } else if (roleThere && [undefined, '', DEFAULT_RUN_ROLE].includes(deps.runRole(lane.run))) {
            // The role came after the lane (its todo created it later).
            deps.setRunSettings(lane.run, { defaultRole: lane.role });
            out.roles.push(lane.run);
        }
        const session = runDefaultSession(lane.run);
        if (!deps.sessionExists(session)) {
            const made = deps.createSession(session, { mode: lane.session.mode, ...(lane.session.basedOn ? { basedOn: lane.session.basedOn } : {}) });
            if (made.ok) { out.sessions.push(session); } else { out.errors.push(`${session}: ${made.error ?? 'not created'}`); }
        }
    }
    return out;
}
