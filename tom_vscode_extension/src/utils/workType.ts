/**
 * The work type (collab_execution 05_cex1): which process runs a queued todo, a queued prompt and a chat prompt — per
 * run (its queue settings' `workType`, utils/runQueueSettings.ts) and per quest (the section `workType` of
 * `extension_config.<quest>.yaml`, managers/extensionConfigStore.ts). There is no workspace level.
 *
 * - **Resolving:** the run's value over the quest's, else the built-in `none`. For the todo category a queued group
 *   decides first: the group's own `work_type`, else the nearest group up its chain that sets one.
 * - **Invalid:** a process that does not exist, one of another category, a todo process that is no release-todo,
 *   group or todo process ({@link isTodoWorkTypeProcess}), or one whose declared revisioning modes leave out the
 *   quest's mode (no mode yet: every process fits).
 * - **Locked:** a release run (its work type is set by its release start and kept for the release's life) and a run
 *   that follows a user-led process (a `user-process` process in progress in its lane).
 * - **The standard runs' category:** a queued prompt of `planning`, `quest-keeper` or `quest-master` runs a process
 *   of that category; a release run's message and event items take `release-master`.
 *
 * Pure.
 */

import { categoriesOf, isTodoWorkTypeProcess, revisioningModesOf, type ProcessDefinition } from './processDefinition';
import { isReleaseRun, normalizeRun } from './processRuns';

/** What a work type is chosen for. */
export type WorkTypeCategory = 'todo' | 'queuedPrompt' | 'chatPrompt';

export const WORK_TYPE_CATEGORIES: readonly WorkTypeCategory[] = ['todo', 'queuedPrompt', 'chatPrompt'];

/** No process: the item runs as a plain prompt. */
export const WORK_TYPE_NONE = 'none';

/** The quest's section in `extension_config.<quest>.yaml`. */
export const WORK_TYPE_SECTION = 'workType';

/** A level's values: a process id or `none` per category. */
export type WorkTypeSettings = Partial<Record<WorkTypeCategory, string>>;

/** A process as the work type reads it (its definition). */
export type WorkTypeProcess = Pick<ProcessDefinition, 'id' | 'categories' | 'input' | 'revisioning_mode'>;

/** The predefined category of the standard runs' queued prompts. */
// eslint-disable-next-line @typescript-eslint/naming-convention -- run names
const STANDARD_RUN_CATEGORY: Readonly<Record<string, string>> = { planning: 'planning', 'quest-keeper': 'quest-keeper', 'quest-master': 'quest-master' };

/** A level's values read back: only the known categories with a non-empty text; undefined when none. */
export function normalizeWorkTypeSettings(raw: unknown): WorkTypeSettings | undefined {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) { return undefined; }
    const out: WorkTypeSettings = {};
    for (const c of WORK_TYPE_CATEGORIES) {
        const v = (raw as Record<string, unknown>)[c];
        if (typeof v === 'string' && v.trim()) { out[c] = v.trim(); }
    }
    return Object.keys(out).length ? out : undefined;
}

/** Every predefined category of a run's queued prompts: the standard runs' and the release runs' `release-master`. */
export const RUN_PROMPT_CATEGORIES: readonly string[] = [...new Set(Object.values(STANDARD_RUN_CATEGORY)), 'release-master'];

/**
 * The run's predefined category for its queued prompts: a standard run's own, `release-master` for a release run's
 * message and event items; undefined for any other run.
 */
export function runPromptCategory(run: string | undefined): string | undefined {
    const name = normalizeRun(run);
    return STANDARD_RUN_CATEGORY[name] ?? (isReleaseRun(name) ? 'release-master' : undefined);
}

/** The process category a work type category takes in `run`. */
export function processCategoryFor(category: WorkTypeCategory, run?: string): string {
    if (category === 'todo') { return 'todo-execution'; }
    if (category === 'chatPrompt') { return 'chat-prompt-execution'; }
    return runPromptCategory(run) ?? 'queued-prompt-execution';
}

export interface WorkTypeContext {
    /** The processes there are (valid definitions). */
    processes: readonly WorkTypeProcess[];
    /** The revisioning mode the processes must fit (06_cex1): the quest's, or the queued unit's own; unset: every process fits. */
    questMode?: string;
    /** How a message names that mode when it is not the quest's: `unit's mode (from the group g1)`. Default `quest's`. */
    modeLabel?: string;
    /** The processes in progress in the run's lane (a user-led one locks it). */
    laneProcesses?: readonly string[];
    /** A queued group and the groups up its chain, nearest first (the todo category). */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo field
    groupChain?: ReadonlyArray<{ id: string; work_type?: string }>;
}

/** Why `value` is no work type of `category` in `run`; undefined when it is one (`none` always is). */
export function workTypeInvalid(value: string, category: WorkTypeCategory, run: string | undefined, ctx: WorkTypeContext): string | undefined {
    if (value === WORK_TYPE_NONE) { return undefined; }
    const def = ctx.processes.find((p) => p.id === value);
    if (!def) { return `no process "${value}" under _ai/processes/`; }
    const wanted = processCategoryFor(category, run);
    const cats = categoriesOf(def);
    if (!cats.includes(wanted)) { return `the process ${value} is no ${wanted} process (its categories: ${cats.join(', ')})`; }
    if (category === 'todo' && !isTodoWorkTypeProcess(def)) {
        return `the process ${value} is no release-todo, group or todo process (its input: ${def.input?.kind ?? 'prompt'})`;
    }
    const modes = revisioningModesOf(def);
    if (ctx.questMode && modes.length && !modes.includes(ctx.questMode as never)) {
        return `the process ${value} runs in the revisioning modes ${modes.join(', ')}, not in the ${ctx.modeLabel ?? 'quest\'s'} ${ctx.questMode}`;
    }
    return undefined;
}

/** Why `run`'s work type is locked; undefined when it is not. */
export function workTypeLock(run: string | undefined, ctx: Pick<WorkTypeContext, 'processes' | 'laneProcesses'>): string | undefined {
    if (run && isReleaseRun(run)) {
        return `the release run ${normalizeRun(run)}'s work type is set by its release start and kept for the release's life`;
    }
    const userLed = (ctx.laneProcesses ?? []).find((id) => categoriesOf(ctx.processes.find((p) => p.id === id)).includes('user-process'));
    return userLed ? `the run ${normalizeRun(run)} follows the user-led process ${userLed}` : undefined;
}

export type WorkTypeSource = 'group' | 'run' | 'quest' | 'built-in';

export interface ResolvedWorkType {
    /** A process id or `none`. */
    value: string;
    source: WorkTypeSource;
    /** The group whose `work_type` decided (source `group`). */
    group?: string;
    /** Why the value does not fit (it is answered all the same: the caller refuses to run it). */
    invalid?: string;
    /** Why the run's work type is locked. */
    locked?: string;
}

/** The levels a work type is read from. */
export interface WorkTypeLevels {
    run?: string;
    /** The run's queue settings' `workType`. */
    runSettings?: WorkTypeSettings;
    /** The quest's `workType` section. */
    quest?: WorkTypeSettings;
}

/** The work type of `category`: a queued group's chain (todo), the run's, the quest's, the built-in `none`. */
export function resolveWorkType(levels: WorkTypeLevels, category: WorkTypeCategory, ctx: WorkTypeContext): ResolvedWorkType {
    const locked = workTypeLock(levels.run, ctx);
    const group = category === 'todo' ? ctx.groupChain?.find((g) => typeof g.work_type === 'string' && g.work_type.trim()) : undefined;
    const picked: Omit<ResolvedWorkType, 'invalid' | 'locked'> = group
        ? { value: group.work_type!.trim(), source: 'group', group: group.id }
        : levels.runSettings?.[category] ? { value: levels.runSettings[category]!, source: 'run' }
            : levels.quest?.[category] ? { value: levels.quest[category]!, source: 'quest' }
                : { value: WORK_TYPE_NONE, source: 'built-in' };
    const invalid = workTypeInvalid(picked.value, category, levels.run, ctx);
    return { ...picked, ...(invalid ? { invalid } : {}), ...(locked ? { locked } : {}) };
}

/** The processes a work type of `category` in `run` may name (fitting ones only), by id. */
export function fittingWorkTypes(category: WorkTypeCategory, run: string | undefined, ctx: WorkTypeContext): string[] {
    return ctx.processes.filter((p) => !workTypeInvalid(p.id, category, run, ctx)).map((p) => p.id).sort();
}

/** The fitting todo processes by input kind (release-todo, group, todo): what tomAi_getWorkType lists. */
export function fittingTodoProcesses(ctx: WorkTypeContext): Record<'releaseTodo' | 'group' | 'todo', string[]> {
    const fitting = fittingWorkTypes('todo', undefined, ctx).map((id) => ctx.processes.find((p) => p.id === id)!);
    const of = (kind: string): string[] => fitting.filter((p) => p.input?.kind === kind).map((p) => p.id);
    return { releaseTodo: of('release-todo'), group: of('group'), todo: of('todo') };
}

/** One value a mode change leaves unfitting. */
export interface UnfittingWorkType {
    level: 'run' | 'quest';
    run?: string;
    category: WorkTypeCategory;
    value: string;
    reason: string;
}

/**
 * The values that do not fit the quest's mode `mode` (06_cex1's mode change): every run's and the quest's value whose
 * process declares modes without `mode`. What the mode-change hook lists, and clears once the user confirms.
 */
export function workTypesUnfittingMode(
    runs: ReadonlyArray<{ run: string; workType?: WorkTypeSettings }>,
    quest: WorkTypeSettings | undefined,
    mode: string,
    processes: readonly WorkTypeProcess[],
): UnfittingWorkType[] {
    const out: UnfittingWorkType[] = [];
    const check = (level: 'run' | 'quest', settings: WorkTypeSettings | undefined, run?: string): void => {
        for (const category of WORK_TYPE_CATEGORIES) {
            const value = settings?.[category];
            if (!value || value === WORK_TYPE_NONE) { continue; }
            const modes = revisioningModesOf(processes.find((p) => p.id === value));
            if (modes.length && !modes.includes(mode as never)) {
                out.push({ level, ...(run ? { run } : {}), category, value, reason: `${value} runs in ${modes.join(', ')}, not in ${mode}` });
            }
        }
    };
    for (const r of runs) { check('run', r.workType, r.run); }
    check('quest', quest);
    return out;
}

/** The standard run's values at its creation: the queued prompt its category's default process (or `none`), the rest `none`. */
export function standardRunWorkType(run: string, defaultProcessOf: (category: string) => string | undefined): WorkTypeSettings {
    const category = runPromptCategory(run);
    return { todo: WORK_TYPE_NONE, queuedPrompt: (category && defaultProcessOf(category)) || WORK_TYPE_NONE, chatPrompt: WORK_TYPE_NONE };
}
