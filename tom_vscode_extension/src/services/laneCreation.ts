/**
 * Creating a lane (collab_execution 05_cex2): what tomAi_createProcessRun and the PROCESS view's new-run dialog do.
 * A lane is a queue with its settings, its sessions and its role — no product, no release, no process: a process is
 * started on a todo with tomAi_startProcess, whose entry names the lane; a release lane only by the release start.
 *
 * - **One checked write:** every argument is checked before anything is written — the name (the run-name rules, not
 *   taken; `rel-…` only with the release start's own flag), no `process`, `product`, `release` or `subject`
 *   (`laneOnly`), the role, the guideline choices, the profiles, the session's base and lifetime, the work type (each
 *   category's process, utils/workType.ts), the variables.
 * - **An agent's `workType.todo` is a proposal:** taken when exactly one fitting process exists, when it equals the
 *   quest's effective todo work type, or when it is the choice a release-todo queuing dialog or a prompt's process
 *   ask recorded for this quest (a token); otherwise the user picks (the fitting processes and `none`, the proposal
 *   first, no deadline). The answer's `workTypeChosenBy` says which.
 * - **Another quest:** through its open window (a window request it carries out and answers), else into its inbox —
 *   the quest's request folder the quest's window takes when it starts (services/windowRequests.ts); the answer's
 *   `delivered` says which.
 *
 * vscode-free: the store, the queue settings, the sessions, the chat variables and the requests come in as ports.
 */

import { runNameError } from '../utils/processRuns';
import { WORK_TYPE_CATEGORIES, WORK_TYPE_NONE, fittingWorkTypes, resolveWorkType, workTypeInvalid,
    type WorkTypeContext, type WorkTypeProcess, type WorkTypeSettings } from '../utils/workType';
import { runDefaultSession, DEFAULT_RUN_SESSION } from '../utils/runSessions';

/** The lane's queue settings a creation may set. */
export interface LaneSettingsInput {
    workType?: WorkTypeSettings;
    defaultRole?: string;
    guidelines?: Record<string, string | string[]>;
    /** The Anthropic profile its items run with unless they name one. */
    defaultProfile?: string;
    autoSend?: boolean;
}

/** The lane's default session `default@<run>`. */
export interface LaneSessionInput {
    /** Default `default@default`. */
    basedOn?: string;
    mode?: 'continue' | 'per-prompt' | 'per-iteration';
    profile?: string;
}

export interface CreateLaneInput {
    run: string;
    /** Another quest (its window, else its inbox). Default: the window's. */
    quest?: string;
    /** Work on it in this window from now on (this window's quest only). Default true. */
    select?: boolean;
    settings?: LaneSettingsInput;
    session?: LaneSessionInput;
    hidden?: boolean;
    /** Custom chat variables of the lane. */
    variables?: Record<string, string>;
    /** Refused (`laneOnly`): a lane has none of them. */
    process?: unknown;
    product?: unknown;
    release?: unknown;
    subject?: unknown;
}

/** Who creates it: an agent (its todo work type a proposal) or the user (the dialog). `releaseStart`: the release start's own call. */
export interface CreateLaneOptions {
    by: 'agent' | 'user';
    releaseStart?: boolean;
}

/** The queue settings written (the queue's own field names). */
export interface LaneSettingsPatch {
    workType?: WorkTypeSettings;
    defaultRole?: string;
    guidelines?: Record<string, string | string[]>;
    defaultAnthropicProfileId?: string;
    autoSend?: boolean;
    hidden?: boolean;
}

export interface LaneCreationPorts {
    windowQuest(): string;
    questExists(quest: string): boolean;
    /** The lanes of the window's quest. */
    lanes(): readonly string[];
    /** Why `role` is no role (undefined: it is one). */
    roleError(role: string): string | undefined;
    /** Why the guideline choices are refused (undefined: fine). */
    guidelinesError(guidelines: unknown): string | undefined;
    profileExists(id: string): boolean;
    sessionExists(name: string): boolean;
    processes(): readonly WorkTypeProcess[];
    /** The quest's revisioning mode; undefined: every process fits. */
    questMode(quest: string): string | undefined;
    /** The quest's `workType` section. */
    questWorkType(quest: string): WorkTypeSettings | undefined;
    /** The todo work type a release-todo queuing dialog or a prompt's process ask recorded for the quest (a token, 08_cex10). */
    recordedTodoWorkType?(quest: string): string | undefined;
    /** The user picks a value; undefined: dismissed. No deadline. */
    pick(o: { title: string; prompt: string; items: Array<{ label: string; value: string; description?: string }> }): Promise<string | undefined>;
    /** Create the lane in the window's quest (its default session is made unless it exists). */
    createLane(run: string, select: boolean, releaseStart: boolean): { ok: true } | { ok: false; error: string };
    createSession(name: string, spec: { basedOn: string; mode?: string; profile?: string }): { ok: true } | { ok: false; error: string };
    setRunSettings(run: string, patch: LaneSettingsPatch): void;
    setVariables(run: string, variables: Record<string, string>): void;
    /** Whether a window of `quest` is open on this machine. */
    windowOpen(quest: string): boolean;
    /** That window creates the lane and answers its JSON. */
    askWindow(quest: string, input: CreateLaneInput): Promise<{ json: string } | { error: string }>;
    /** Put the creation into the quest's inbox (its window carries it out when it starts). */
    postToInbox(quest: string, input: CreateLaneInput): boolean;
}

type Json = Record<string, unknown>;

const fail = (code: string, error: string, extra: Json = {}): Json => ({ ok: false, code, error, ...extra });

const RUN_OPTION_KEYS = ['process', 'product', 'release', 'subject'] as const;

/** The checks that need no quest of this window (also run before a creation goes to another quest). */
function checkArguments(ports: LaneCreationPorts, input: CreateLaneInput, opts: CreateLaneOptions): Json | undefined {
    if (typeof input?.run !== 'string' || !input.run.trim()) { return fail('runRequired', '`run` is required: the new lane\'s name'); }
    const given = RUN_OPTION_KEYS.filter((k) => input[k] !== undefined);
    if (given.length) {
        return fail('laneOnly', `a lane has no ${given.join(', ')}: create the lane, then start a process on a todo with tomAi_startProcess {todoId, process, run}; a release and its lane are started with tomAi_startRelease`);
    }
    const nameError = runNameError(input.run.trim(), { releaseStart: opts.releaseStart === true });
    if (nameError) { return fail(input.run.trim().startsWith('rel-') ? 'releaseLane' : 'invalidName', nameError); }
    const s = input.settings ?? {};
    if (s.defaultRole !== undefined) {
        const bad = typeof s.defaultRole === 'string' ? ports.roleError(s.defaultRole) : '`settings.defaultRole` is a role name';
        if (bad) { return fail('unknownRole', bad); }
    }
    if (s.guidelines !== undefined) {
        const bad = ports.guidelinesError(s.guidelines);
        if (bad) { return fail('unknownGuidelines', bad); }
    }
    for (const [key, id] of [['settings.defaultProfile', s.defaultProfile], ['session.profile', input.session?.profile]] as const) {
        if (id !== undefined && (typeof id !== 'string' || !ports.profileExists(id))) { return fail('unknownProfile', `\`${key}\`: there is no Anthropic profile "${String(id)}"`); }
    }
    if (s.autoSend !== undefined && typeof s.autoSend !== 'boolean') { return fail('invalidSettings', '`settings.autoSend` is true or false'); }
    if (input.hidden !== undefined && typeof input.hidden !== 'boolean') { return fail('invalidSettings', '`hidden` is true or false'); }
    const mode = input.session?.mode;
    if (mode !== undefined && !['continue', 'per-prompt', 'per-iteration'].includes(mode)) { return fail('invalidSession', '`session.mode` is continue, per-prompt or per-iteration'); }
    if (input.variables !== undefined) {
        const bad = typeof input.variables !== 'object' || input.variables === null || Array.isArray(input.variables)
            || Object.entries(input.variables).some(([k, v]) => !/^[A-Za-z][A-Za-z0-9_-]*$/.test(k) || typeof v !== 'string');
        if (bad) { return fail('invalidVariables', '`variables` maps a chat variable name (letters, digits, `_`, `-`) to a text'); }
    }
    return undefined;
}

/** The work type's checks: each category's value must fit the category in the new lane. */
function checkWorkType(workType: WorkTypeSettings | undefined, run: string, ctx: WorkTypeContext): Json | undefined {
    for (const category of WORK_TYPE_CATEGORIES) {
        const value = workType?.[category];
        if (value === undefined) { continue; }
        const invalid = workTypeInvalid(value, category, run, ctx);
        if (invalid) {
            return fail('invalidWorkType', `\`settings.workType.${category}\`: ${invalid}`, { fitting: [...fittingWorkTypes(category, run, ctx), WORK_TYPE_NONE] });
        }
    }
    const unknown = Object.keys(workType ?? {}).filter((k) => !(WORK_TYPE_CATEGORIES as readonly string[]).includes(k));
    return unknown.length ? fail('invalidWorkType', `\`settings.workType\` has no category ${unknown.join(', ')} (${WORK_TYPE_CATEGORIES.join(', ')})`) : undefined;
}

/** How the todo work type was chosen. */
export type WorkTypeChosenBy = 'given' | 'singleFit' | 'questWorkType' | 'recordedChoice' | 'user';

/** An agent's todo work type: the proposal's fate (see the module comment). Undefined value: the user dismissed the picker. */
async function decideTodoWorkType(ports: LaneCreationPorts, quest: string, run: string, proposal: string, ctx: WorkTypeContext): Promise<{ value?: string; by: WorkTypeChosenBy }> {
    const fitting = fittingWorkTypes('todo', run, ctx);
    if (fitting.length === 1 && proposal === fitting[0]) { return { value: proposal, by: 'singleFit' }; }
    if (resolveWorkType({ quest: ports.questWorkType(quest) }, 'todo', ctx).value === proposal) { return { value: proposal, by: 'questWorkType' }; }
    if (ports.recordedTodoWorkType?.(quest) === proposal) { return { value: proposal, by: 'recordedChoice' }; }
    const options = [proposal, ...fitting.filter((p) => p !== proposal), ...(proposal === WORK_TYPE_NONE ? [] : [WORK_TYPE_NONE])];
    const picked = await ports.pick({
        title: `Todo work type of the new lane ${run}`,
        prompt: `An agent proposes ${proposal} as the process that runs the todos queued in lane ${run} of ${quest}. Pick the work type.`,
        items: options.map((o) => ({ label: o, value: o, ...(o === proposal ? { description: 'proposed' } : {}) })),
    });
    return { ...(picked !== undefined ? { value: picked } : {}), by: 'user' };
}

/** Create a lane: checked, then written in one go (see the module comment). */
export async function createLane(ports: LaneCreationPorts, input: CreateLaneInput, opts: CreateLaneOptions): Promise<Json> {
    const refused = checkArguments(ports, input, opts);
    if (refused) { return refused; }
    const run = input.run.trim();
    const windowQuest = ports.windowQuest();
    const quest = input.quest || windowQuest;
    if (!quest) { return fail('noQuest', 'no quest: the window has none and `quest` names none'); }
    const mode = ports.questMode(quest);
    const ctx: WorkTypeContext = { processes: ports.processes(), ...(mode ? { questMode: mode } : {}) };
    const badWorkType = checkWorkType(input.settings?.workType, run, ctx);
    if (badWorkType) { return badWorkType; }

    // Another quest: its window creates it, else its inbox holds it for the window's start.
    if (quest !== windowQuest) {
        if (!ports.questExists(quest)) { return fail('unknownQuest', `there is no quest "${quest}" (_ai/quests/${quest}/)`); }
        const forward: CreateLaneInput = { ...input, quest: undefined };
        delete forward.quest;
        if (ports.windowOpen(quest)) {
            const answer = await ports.askWindow(quest, forward);
            if ('error' in answer) { return fail('windowNoAnswer', `the window of quest ${quest} did not create the lane: ${answer.error}`, { quest, run }); }
            try { return { ...(JSON.parse(answer.json) as Json), quest, delivered: 'window' }; } catch { return fail('windowNoAnswer', `the window of quest ${quest} answered no JSON`, { quest, run }); }
        }
        if (!ports.postToInbox(quest, forward)) { return fail('inboxUnwritable', `the creation could not be put into the inbox of ${quest}`, { quest, run }); }
        return { ok: true, quest, run, created: false, delivered: 'inbox', note: `no window of ${quest} is open: its window creates the lane when it starts (the checks that need its lanes run then)` };
    }

    if (ports.lanes().includes(run)) { return fail('runTaken', `the quest ${quest} has a run "${run}" already`); }
    const basedOn = input.session?.basedOn ?? DEFAULT_RUN_SESSION;
    if (!ports.sessionExists(basedOn) && basedOn !== DEFAULT_RUN_SESSION) { return fail('invalidSession', `\`session.basedOn\`: there is no session "${basedOn}"`); }

    // The todo work type an agent names is a proposal.
    const workType: WorkTypeSettings | undefined = input.settings?.workType ? { ...input.settings.workType } : undefined;
    let workTypeChosenBy: WorkTypeChosenBy | null = workType?.todo !== undefined ? 'given' : null;
    if (opts.by === 'agent' && workType?.todo !== undefined) {
        const decided = await decideTodoWorkType(ports, quest, run, workType.todo, ctx);
        if (decided.value === undefined) { return fail('declined', `the user dismissed the todo work type for lane ${run}: nothing was created`, { quest, run, proposal: workType.todo }); }
        workType.todo = decided.value;
        workTypeChosenBy = decided.by;
    }

    // The default session first, as asked: the lane's creation then leaves it as it is.
    const sessionName = runDefaultSession(run);
    if (input.session) {
        const made = ports.createSession(sessionName, { basedOn, ...(input.session.mode ? { mode: input.session.mode } : {}), ...(input.session.profile ? { profile: input.session.profile } : {}) });
        if (!made.ok) { return fail('invalidSession', made.error); }
    }
    const created = ports.createLane(run, input.select !== false, opts.releaseStart === true);
    if (!created.ok) { return fail('notCreated', created.error); }
    const s = input.settings ?? {};
    const patch: LaneSettingsPatch = {
        ...(workType ? { workType } : {}),
        ...(s.defaultRole !== undefined ? { defaultRole: s.defaultRole } : {}),
        ...(s.guidelines !== undefined ? { guidelines: s.guidelines } : {}),
        ...(s.defaultProfile !== undefined ? { defaultAnthropicProfileId: s.defaultProfile } : {}),
        ...(s.autoSend !== undefined ? { autoSend: s.autoSend } : {}),
        ...(input.hidden !== undefined ? { hidden: input.hidden } : {}),
    };
    if (Object.keys(patch).length) { ports.setRunSettings(run, patch); }
    if (input.variables && Object.keys(input.variables).length) { ports.setVariables(run, input.variables); }
    return {
        ok: true, quest, run, created: true, delivered: 'local', selected: input.select !== false,
        settings: patch,
        session: { name: sessionName, basedOn, ...(input.session?.mode ? { mode: input.session.mode } : {}), ...(input.session?.profile ? { profile: input.session.profile } : {}) },
        ...(input.variables ? { variables: Object.keys(input.variables) } : {}),
        workTypeChosenBy,
    };
}
