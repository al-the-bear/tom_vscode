/**
 * Reading and setting the work type (collab_execution 05_cex1; utils/workType.ts): what tomAi_getWorkType answers and
 * tomAi_setWorkType writes, and the hook the quest's mode change calls (06_cex1).
 *
 * - **Reading:** each category's effective value with its source, `invalid` and `locked`, both levels as written, the
 *   quest's mode, the fitting release-todo, group and todo processes, the run's predefined category.
 * - **Setting:** checked — a known level and category, a process (or `none`) that fits the category in that run, not a
 *   locked run. An agent's todo work type is a proposal: written when it changes nothing the user chose (the level
 *   holds no value yet, or the same one), else the user picks (the fitting processes and `none`, the proposal first,
 *   no deadline). An agent's prompt work types are written as given, each change a USER NOTIFICATIONS entry naming the
 *   old and the new value and the agent's run.
 * - **The mode change:** the values that no longer fit are listed, and cleared once the user confirms.
 *
 * vscode-free: the settings, the processes, the picker and the notifications come in as ports.
 */

import { WORK_TYPE_CATEGORIES, WORK_TYPE_NONE, fittingTodoProcesses, fittingWorkTypes, resolveWorkType, runPromptCategory, workTypeInvalid, workTypeLock, workTypesUnfittingMode,
    type UnfittingWorkType, type WorkTypeCategory, type WorkTypeContext, type WorkTypeProcess, type WorkTypeSettings } from '../utils/workType';
import { normalizeRun } from '../utils/processRuns';

export interface WorkTypePorts {
    /** The window's quest. */
    windowQuest(): string;
    /** The window's run (a run level without `run`). */
    windowRun(): string;
    /** The processes there are (valid definitions). */
    processes(): readonly WorkTypeProcess[];
    /** The quest's revisioning mode; undefined until the mode exists (06_cex1): every process fits. */
    questMode(quest: string): string | undefined;
    /** The processes in progress in a lane of the window's quest. */
    laneProcesses(run: string): readonly string[];
    /** Every run of the window's quest with settings of its own, with its work type. */
    runs(): ReadonlyArray<{ run: string; workType?: WorkTypeSettings }>;
    runWorkType(run: string): WorkTypeSettings | undefined;
    setRunWorkType(run: string, value: WorkTypeSettings | undefined): void;
    questWorkType(quest: string): WorkTypeSettings | undefined;
    setQuestWorkType(quest: string, value: WorkTypeSettings | undefined): void;
    /** The run the calling agent's turn belongs to. */
    callerRun(): string;
    /** The user picks a value (undefined: dismissed). No deadline. */
    pick(o: { title: string; prompt: string; items: Array<{ label: string; value: string; description?: string }> }): Promise<string | undefined>;
    /** A USER NOTIFICATIONS entry. */
    notify(title: string, message: string): void;
    /** The user confirms (true) or not. */
    confirm(message: string, detail: string): Promise<boolean>;
}

type Json = Record<string, unknown>;

function context(ports: WorkTypePorts, quest: string, run?: string): WorkTypeContext {
    const mode = ports.questMode(quest);
    return {
        processes: ports.processes(),
        ...(mode ? { questMode: mode } : {}),
        ...(run ? { laneProcesses: ports.laneProcesses(run) } : {}),
    };
}

const isCategory = (c: unknown): c is WorkTypeCategory => typeof c === 'string' && (WORK_TYPE_CATEGORIES as readonly string[]).includes(c);

/** tomAi_getWorkType: the effective work types of `run` (default: the window's) in the window's quest, or the quest level of `quest`. */
export function getWorkType(ports: WorkTypePorts, input: { run?: string; quest?: string }): Json {
    const windowQuest = ports.windowQuest();
    const quest = input.quest || windowQuest;
    if (!quest) { return { ok: false, code: 'noQuest', error: 'no quest: the window has none and `quest` names none' }; }
    const own = quest === windowQuest;
    const run = own ? normalizeRun(input.run || ports.windowRun()) : undefined;
    if (!own && input.run) {
        return { ok: false, code: 'otherQuestRun', error: `the runs of ${quest} are its window's: read them there; without \`run\` this answers its quest level` };
    }
    const ctx = context(ports, quest, run);
    const questLevel = ports.questWorkType(quest) ?? {};
    const runLevel = run ? ports.runWorkType(run) ?? {} : undefined;
    const effective = Object.fromEntries(WORK_TYPE_CATEGORIES.map((c) => [c, resolveWorkType({ ...(run ? { run } : {}), ...(runLevel ? { runSettings: runLevel } : {}), quest: questLevel }, c, ctx)]));
    return {
        ok: true,
        quest,
        ...(run ? { run, runCategory: runPromptCategory(run) ?? null } : {}),
        effective,
        levels: { ...(runLevel ? { run: runLevel } : {}), quest: questLevel },
        ...(run && workTypeLock(run, ctx) ? { locked: workTypeLock(run, ctx) } : {}),
        mode: ctx.questMode ?? null,
        fitting: {
            ...fittingTodoProcesses(ctx),
            queuedPrompt: fittingWorkTypes('queuedPrompt', run, ctx),
            chatPrompt: fittingWorkTypes('chatPrompt', run, ctx),
        },
    };
}

export interface SetWorkTypeInput {
    level: string;
    category: string;
    value: string;
    run?: string;
}

/** tomAi_setWorkType (by an agent) or a panel's picker (by the user): checked, then written; see the module comment. */
export async function setWorkType(ports: WorkTypePorts, input: SetWorkTypeInput, by: 'agent' | 'user'): Promise<Json> {
    const quest = ports.windowQuest();
    if (!quest) { return { ok: false, code: 'noQuest', error: 'no quest is active in this window' }; }
    if (input.level !== 'run' && input.level !== 'quest') { return { ok: false, code: 'invalidLevel', error: '`level` is `run` or `quest` (there is no workspace level)' }; }
    if (!isCategory(input.category)) { return { ok: false, code: 'invalidCategory', error: `\`category\` is one of ${WORK_TYPE_CATEGORIES.join(', ')}` }; }
    const category = input.category;
    const value = typeof input.value === 'string' ? input.value.trim() : '';
    if (!value) { return { ok: false, code: 'invalidValue', error: '`value` is a process id or `none`' }; }
    const run = input.level === 'run' ? normalizeRun(input.run || ports.windowRun()) : undefined;
    const ctx = context(ports, quest, run);
    const locked = run ? workTypeLock(run, ctx) : undefined;
    if (locked) { return { ok: false, code: 'workTypeLocked', error: `${locked}: its work type is not set here; nothing was written` }; }
    const invalid = workTypeInvalid(value, category, run, ctx);
    if (invalid) {
        return { ok: false, code: 'invalidWorkType', error: `${invalid}; nothing was written`, fitting: [...fittingWorkTypes(category, run, ctx), WORK_TYPE_NONE] };
    }
    const current = run ? ports.runWorkType(run) : ports.questWorkType(quest);
    const old = current?.[category];
    const where = run ? `run ${run}` : `quest ${quest}`;
    let chosen = value;
    let asked = false;
    // An agent's todo work type is a proposal: the user decides when it would change their choice.
    if (by === 'agent' && category === 'todo' && old !== undefined && old !== value) {
        asked = true;
        const options = [value, ...fittingWorkTypes('todo', run, ctx).filter((p) => p !== value), ...(value === WORK_TYPE_NONE ? [] : [WORK_TYPE_NONE])];
        const picked = await ports.pick({
            title: `Todo work type of the ${where}`,
            prompt: `An agent proposes ${value} for the ${where}'s todos (now ${old}). Pick the work type to keep.`,
            items: options.map((o) => ({ label: o, value: o, ...(o === value ? { description: 'proposed' } : o === old ? { description: 'now' } : {}) })),
        });
        if (picked === undefined) { return { ok: false, code: 'declined', error: `the user kept ${old}: nothing was written`, value: old, proposal: value }; }
        const pickedInvalid = workTypeInvalid(picked, category, run, ctx);
        if (pickedInvalid) { return { ok: false, code: 'invalidWorkType', error: `${pickedInvalid}; nothing was written` }; }
        chosen = picked;
    }
    if (old !== chosen) {
        const next = { ...(current ?? {}), [category]: chosen };
        if (run) { ports.setRunWorkType(run, next); } else { ports.setQuestWorkType(quest, next); }
        if (by === 'agent' && category !== 'todo') {
            ports.notify('Work type changed', `The ${category} work type of the ${where}: ${old ?? '(not set)'} → ${chosen} — set by an agent of run ${ports.callerRun()}.`);
        }
    }
    return {
        ok: true, quest, level: input.level, ...(run ? { run } : {}), category, value: chosen, previous: old ?? null,
        changed: old !== chosen, ...(asked ? { askedUser: true, proposal: value } : {}),
    };
}

/**
 * The quest's mode changed to `mode` (06_cex1): the values that no longer fit are listed and, once the user confirms,
 * cleared (the level then falls back: the run to the quest, the quest to `none`). Answers what was cleared.
 */
export async function onQuestModeChange(ports: WorkTypePorts, mode: string): Promise<UnfittingWorkType[]> {
    const quest = ports.windowQuest();
    if (!quest) { return []; }
    const unfitting = workTypesUnfittingMode(ports.runs(), ports.questWorkType(quest), mode, ports.processes());
    if (!unfitting.length) { return []; }
    const lines = unfitting.map((u) => `${u.level === 'run' ? `run ${u.run}` : `quest ${quest}`}: ${u.category} ${u.value} — ${u.reason}`);
    if (!await ports.confirm(`The revisioning mode ${mode} leaves ${unfitting.length} work type value(s) unfitting. Clear them?`, lines.join('\n'))) { return []; }
    for (const u of unfitting) {
        const current = u.level === 'run' ? ports.runWorkType(u.run!) : ports.questWorkType(quest);
        const next: WorkTypeSettings = { ...(current ?? {}) };
        delete next[u.category];
        const value = Object.keys(next).length ? next : undefined;
        if (u.level === 'run') { ports.setRunWorkType(u.run!, value); } else { ports.setQuestWorkType(quest, value); }
    }
    return unfitting;
}
