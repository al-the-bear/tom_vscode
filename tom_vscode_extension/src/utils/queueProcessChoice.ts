/**
 * The process a queued todo, group or `<prefix>*` walk runs with (release_cycles 02b_rcy4, DP-part-cex-rework-5 (a)):
 * the choice of the picker shown when one is queued, and of the queue tools' `process` argument.
 *
 * - **The choice** (`processChoice`, stored on the queue item with the process in its work type pin, utils/
 *   workTypeItems.ts): `none` — the item runs as a plain prompt item; `workType` — the work type, looked up when it runs
 *   (the todo's `work_type`, else the nearest group up its chain that sets one, else the lane's, else the quest's);
 *   `explicit` — the process picked.
 * - **What it does:** a single todo or a group runs the process on itself (a TODO / GROUP item becomes a process item
 *   when it starts, the members of a group by their own work type); a walk starts the process on each walked todo in
 *   turn, when the walk reaches it ({@link walkTodoProcess}).
 * - **The picker** ({@link processPickerModel}): *none*, the work type (preselected, with its value and source), the
 *   process already in progress on the todo (*continue*, preselected over the work type), and the processes whose
 *   input fits, by category; *Remember as the todo's work type* is offered for a todo and a group.
 * - **Refused** ({@link processChoiceRefusal}): a process in the `default` lane, which runs none
 *   (`defaultLaneNoProcess`), a process whose input does not fit (`processInputMismatch`), another
 *   process than its work type in a release lane (`workTypeLocked`), a process already in progress on the todo in
 *   another lane (`processInOtherLane`).
 *
 * Pure.
 */

import { categoriesOf, inputKindOf, PROCESS_CATEGORIES, type ProcessInputKind } from './processDefinition';
import { todoInputKind, type ProcessItemTodo } from './processItem';
import { DEFAULT_RUN, normalizeRun, isReleaseRun } from './processRuns';
import { parseTodoWalk } from './queueStep3Utils';
import { WORK_TYPE_NONE, resolveWorkType, type ResolvedWorkType, type WorkTypeContext, type WorkTypeLevels, type WorkTypeProcess } from './workType';
import type { TodoProcessEntry } from './todoReleaseModel';

/** How the process of a queued unit was chosen. */
export type ProcessChoice = 'none' | 'workType' | 'explicit';

export const PROCESS_CHOICES: readonly ProcessChoice[] = ['none', 'workType', 'explicit'];

/** What is queued: a single todo, a group, or a `<prefix>*` walk. */
export type QueuedUnit =
    | { kind: 'todo' | 'group'; quest: string; id: string }
    | { kind: 'walk'; prefix: string };

/** The unit a repeat count queues; undefined for a plain prompt (or a counter repeat). */
export function queuedUnitOf(repeatCount: unknown): QueuedUnit | undefined {
    const walk = parseTodoWalk(repeatCount);
    if (!walk) { return undefined; }
    return walk.kind === 'prefix' ? { kind: 'walk', prefix: walk.prefix } : { kind: walk.kind, quest: walk.quest, id: walk.id };
}

/** The work type pin a choice stores: `none`, the process, or no pin (the work type, looked up when it runs). */
export function choicePin(choice: ProcessChoice, process?: string): string | undefined {
    if (choice === 'none') { return WORK_TYPE_NONE; }
    return choice === 'explicit' ? process : undefined;
}

/** The choice a tool's `process` argument means: unset the work type, `none`, else the process named. */
export function choiceOfArgument(process: string | undefined): { choice: ProcessChoice; process?: string } {
    const p = process?.trim();
    if (!p) { return { choice: 'workType' }; }
    if (p === WORK_TYPE_NONE) { return { choice: 'none' }; }
    return { choice: 'explicit', process: p };
}

/** The choice a pin stands for (an item queued before the choice was stored). */
export function choiceOfPin(pin: string | undefined): ProcessChoice {
    if (!pin) { return 'workType'; }
    return pin === WORK_TYPE_NONE ? 'none' : 'explicit';
}

/** The input kind a todo of `unit` offers: a walk walks single todos. */
function offeredKind(unit: QueuedUnit, todo: ProcessItemTodo | undefined): ProcessInputKind {
    if (unit.kind === 'walk') { return 'todo'; }
    return todo ? todoInputKind(todo) : unit.kind;
}

/** Whether `def` runs a todo of input `offered` (a group process also a single todo, through its wrapper). */
export function processFitsInput(def: WorkTypeProcess | undefined, offered: ProcessInputKind): boolean {
    if (!def || !categoriesOf(def).includes('todo-execution')) { return false; }
    const kind = inputKindOf(def);
    return kind === offered || (offered === 'todo' && kind === 'group');
}

/** An open entry of a todo's `processes`: not completed or aborted. */
export function openProcessEntries(entries: readonly TodoProcessEntry[] | undefined): TodoProcessEntry[] {
    return (entries ?? []).filter((e) => {
        const s = String(e.status ?? '').toLowerCase();
        const position = e.position as { levels?: Array<{ completed?: boolean }> } | undefined;
        const done = position?.levels?.[0]?.completed === true;
        return !done && s !== 'completed' && s !== 'aborted' && s !== 'cancelled' && s !== 'done';
    });
}

/** A refusal of a choice, with its code. */
export interface ProcessChoiceRefusal { code: 'processInputMismatch' | 'workTypeLocked' | 'processInOtherLane' | 'unknownProcess' | 'defaultLaneNoProcess'; error: string }

/**
 * Why `process` may not run `unit` in lane `run`; undefined when it may. `todo` is the queued todo or group (a walk:
 * none, its todos are checked when it reaches them), `effective` the lane's work type for it, `processes` the
 * definitions there are.
 */
export function processChoiceRefusal(o: {
    unit: QueuedUnit;
    process: string;
    run: string | undefined;
    todo?: ProcessItemTodo & { processes?: readonly TodoProcessEntry[] };
    effective?: string;
    processes: readonly WorkTypeProcess[];
}): ProcessChoiceRefusal | undefined {
    if (o.process === WORK_TYPE_NONE) { return undefined; }
    if (normalizeRun(o.run) === DEFAULT_RUN) {
        return { code: 'defaultLaneNoProcess', error: `the lane "default" runs no process: queue ${o.unit.kind === 'walk' ? `the walk over ${o.unit.prefix}*` : o.unit.id} with ${o.process} into another lane, or with none` };
    }
    const def = o.processes.find((p) => p.id === o.process);
    if (!def) { return { code: 'unknownProcess', error: `no process "${o.process}" under _ai/processes/` }; }
    const offered = offeredKind(o.unit, o.todo);
    if (!processFitsInput(def, offered)) {
        return { code: 'processInputMismatch', error: `the process ${o.process} works on a ${inputKindOf(def)}${categoriesOf(def).includes('todo-execution') ? '' : ' (it is no todo-execution process)'}, but ${o.unit.kind === 'walk' ? `the walk over ${o.unit.prefix}* runs single todos` : `${o.unit.id} is a ${offered}`}` };
    }
    const run = normalizeRun(o.run);
    // A release lane's work type is its release start's (unknown here for another quest's lane: every process refused).
    if (isReleaseRun(run) && o.process !== o.effective) {
        return { code: 'workTypeLocked', error: `the release lane ${run}${o.effective !== undefined ? ` runs ${o.effective}` : ''}: its work type is set by its release start, another process is refused` };
    }
    const other = openProcessEntries(o.todo?.processes).find((e) => e.process === o.process && e.run && normalizeRun(e.run) !== run);
    if (other) {
        return { code: 'processInOtherLane', error: `the process ${o.process} is in progress on ${o.todo!.id} in the lane ${normalizeRun(other.run)}: queue it there` };
    }
    return undefined;
}

/** Whether `p`'s declared revisioning modes include the quest's (no mode yet, or none declared: it fits). */
function modeFits(p: WorkTypeProcess, mode: string | undefined): boolean {
    const modes = ([] as string[]).concat((p.revisioning_mode as string | string[] | undefined) ?? []);
    return !mode || !modes.length || modes.includes(mode);
}

// ---- the picker -------------------------------------------------------------------------------------------------

/** One entry of the picker. */
export interface ProcessPickerEntry {
    key: string;
    choice: ProcessChoice;
    /** The process (explicit, continue), or the work type's value. */
    process?: string;
    label: string;
    description?: string;
    /** The category section it is listed in (explicit processes). */
    section?: string;
    /** The process already in progress on the todo. */
    continues?: boolean;
}

/** The picker for a queued unit: its entries, the one preselected, whether Remember is offered. */
export interface ProcessPickerModel {
    entries: ProcessPickerEntry[];
    preselected: string;
    /** *Remember as the todo's work type*: for a todo and a group. */
    remember: boolean;
    /** The work type as looked up now. */
    workType: ResolvedWorkType;
}

/**
 * The picker of `unit` queued into `levels.run`: *none*, the work type (value and source; the todo's own
 * `work_type` and its groups come first through `ctx.groupChain`), the process in progress on the todo
 * (*continue*), and every process whose input fits, grouped by category in the categories' order.
 */
export function processPickerModel(o: {
    unit: QueuedUnit;
    todo?: ProcessItemTodo & { processes?: readonly TodoProcessEntry[] };
    levels: WorkTypeLevels;
    ctx: WorkTypeContext;
}): ProcessPickerModel {
    const workType = resolveWorkType(o.levels, 'todo', o.unit.kind === 'walk' ? { ...o.ctx, groupChain: undefined } : o.ctx);
    const run = normalizeRun(o.levels.run);
    const offered = offeredKind(o.unit, o.todo);
    const source = workType.source === 'group' && workType.group ? `group ${workType.group}` : workType.source;
    const entries: ProcessPickerEntry[] = [
        { key: 'none', choice: 'none', label: 'none', description: 'a plain prompt item, no process' },
        {
            key: 'workType', choice: 'workType', process: workType.value,
            label: `the work type: ${workType.value}`,
            description: o.unit.kind === 'walk' ? `${source}; each walked todo's own work type when it is reached` : source,
        },
    ];
    const running = o.unit.kind === 'walk' ? undefined : openProcessEntries(o.todo?.processes).find((e) => !e.run || normalizeRun(e.run) === run);
    if (running) {
        entries.push({ key: `continue:${running.process}`, choice: 'explicit', process: running.process, label: `continue ${running.process}`, description: `in progress on ${o.unit.kind === 'walk' ? '' : o.unit.id}`, continues: true });
    }
    const fitting = o.ctx.processes.filter((p) => processFitsInput(p, offered) && modeFits(p, o.ctx.questMode));
    const order = (c: string): number => { const i = (PROCESS_CATEGORIES as readonly string[]).indexOf(c); return i < 0 ? PROCESS_CATEGORIES.length : i; };
    const sections = [...new Set(fitting.flatMap((p) => categoriesOf(p)))].sort((a, b) => order(a) - order(b) || a.localeCompare(b));
    for (const section of sections) {
        for (const p of fitting.filter((x) => categoriesOf(x).includes(section)).sort((a, b) => a.id.localeCompare(b.id))) {
            if (running?.process === p.id) { continue; }
            entries.push({ key: `explicit:${section}:${p.id}`, choice: 'explicit', process: p.id, label: p.id, description: `${inputKindOf(p)} input`, section });
        }
    }
    return { entries, preselected: running ? `continue:${running.process}` : 'workType', remember: o.unit.kind !== 'walk', workType };
}

// ---- a walk -----------------------------------------------------------------------------------------------------

/**
 * The process a walk starts on todo `todoId` when it reaches it; undefined: the todo is sent as the walk's prompt
 * (choice `none`, no choice stored, or a work type of `none`). `resolve` looks the todo's work type up.
 */
export function walkTodoProcess(item: { repeatCount?: unknown; processChoice?: ProcessChoice; workType?: string }, resolve: () => ResolvedWorkType): string | undefined {
    if (queuedUnitOf(item.repeatCount)?.kind !== 'walk' || !item.processChoice || item.processChoice === 'none') { return undefined; }
    const process = item.processChoice === 'explicit' ? item.workType : resolve().value;
    return process && process !== WORK_TYPE_NONE ? process : undefined;
}

/**
 * The header line of a walk queued with a process: `process: <id> on each walked todo (explicit)`, `process: each
 * walked todo's work type`, `process: none`; undefined for anything else (a walk without a choice, a todo, a group).
 */
export function walkProcessLine(item: { repeatCount?: unknown; processChoice?: ProcessChoice; workType?: string }): string | undefined {
    if (queuedUnitOf(item.repeatCount)?.kind !== 'walk' || !item.processChoice) { return undefined; }
    if (item.processChoice === 'none') { return 'process: none (a plain walk)'; }
    return item.processChoice === 'explicit' ? `process: ${item.workType ?? '?'} on each walked todo (explicit)` : 'process: each walked todo\'s work type';
}
