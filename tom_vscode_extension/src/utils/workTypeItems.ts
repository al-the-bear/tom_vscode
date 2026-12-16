/**
 * The work type applied to queue items (collab_execution 05_cex3; utils/workType.ts resolves it).
 *
 * - **When an item starts** the queue looks its work type up: a TODO item (one todo, a release phase todo) or a GROUP
 *   item takes the todo work type — the queued group's own `work_type`, else the nearest group up its chain, else the
 *   run's, else the quest's — and becomes a process item on that todo; a queued prompt (the queue editor's Add, the
 *   chat panel's Save to queue and Queue next, Telegram, agents' plain prompts, message items) takes the queued-prompt
 *   work type, and a chat panel Send routed through the queue the chat-prompt work type: the prompt is put into a
 *   prompt todo (utils/promptTodos.ts) and the item becomes a process item on it. `none`: the item runs as it is.
 * - **Not looked up** ({@link workTypeExclusion}): items a running process queues (its prompts, its children, its
 *   walks), the extension's own items (control items, process-move markers, the informed session's read-in,
 *   compaction and re-seed, done notifications), timers that name their process (their items are process items already), walks (`<prefix>*`,
 *   repeats), prompts with pre-prompts or follow-ups of their own, chat sends shown in the queue, items of the
 *   `default` lane (it runs no process) and process items. A **pinned** item (`workType: <process> | none`)
 *   takes its pin instead.
 * - **Locks:** in a run following a user-led process, queued prompts skip the queued-prompt process (the stored value
 *   stays and returns when the lock ends); a release lane's work type is its release start's.
 * - **The process picker** of 02b_rcy4 ({@link processPickerChoice}): preselection, the fitting processes per queued
 *   kind and mode, and when it is not shown.
 *
 * Pure.
 */

/* eslint-disable @typescript-eslint/naming-convention -- `work_type`: the todo schema's YAML key */

import { DEFAULT_RUN, normalizeRun } from './processRuns';
import {
    WORK_TYPE_NONE, fittingWorkTypes, resolveWorkType, workTypeInvalid, workTypeLock,
    type ResolvedWorkType, type WorkTypeCategory, type WorkTypeContext, type WorkTypeLevels,
} from './workType';
import { categoriesOf, inputKindOf } from './processDefinition';

/** A queue item, as far as the work type reads it (QueuedPrompt's fields). */
export interface WorkTypeItem {
    status?: string;
    type?: string;
    run?: string;
    /** `todo:<quest>/<id>`, `group:<quest>/<id>`, `<prefix>*`, a number. */
    repeatCount?: number | string;
    /** The pin: a process id or `none`. */
    workType?: string;
    /** A chat panel Send routed through the queue: the chat-prompt work type. */
    workTypeCategory?: 'chatPrompt';
    process?: unknown;
    processRun?: unknown;
    processChild?: unknown;
    processItem?: boolean;
    processMove?: unknown;
    control?: unknown;
    keeperKind?: string;
    notificationOf?: string;
    chatSource?: string;
    prePrompts?: readonly unknown[];
    followUps?: readonly unknown[];
    /** A message run in the between-prompts slot of its lane's running process item (the queue sets it). */
    inProcessSlot?: boolean;
}

/** What a queued item is: a todo-ish unit (its kind and todo) or a prompt. */
export type WorkTypeUnit =
    | { kind: 'todo' | 'group'; quest: string; id: string }
    | { kind: 'prompt' };

/** The unit of an item: a TODO item, a GROUP item, else a prompt. */
export function workTypeUnitOf(item: Pick<WorkTypeItem, 'repeatCount'>): WorkTypeUnit {
    const m = typeof item.repeatCount === 'string' ? /^(todo|group):([^/\s]+)\/(\S+)$/.exec(item.repeatCount.trim()) : null;
    return m ? { kind: m[1] as 'todo' | 'group', quest: m[2], id: m[3] } : { kind: 'prompt' };
}

/** The quest keeper's items that are the informed session's bookkeeping (their answers are read): never through a process. */
const KEEPER_BOOKKEEPING: ReadonlySet<string> = new Set(['read-in', 'compaction', 'reseed']);

/** Why the work type is not looked up for `item`; undefined when it is. */
export function workTypeExclusion(item: WorkTypeItem): string | undefined {
    if (item.process) { return 'a process item'; }
    if (item.processRun || item.processChild || item.processItem) { return 'an item a running process queued'; }
    if (item.processMove !== undefined || item.control !== undefined) { return 'a control item'; }
    // The informed session's own bookkeeping goes as it is: its answers are read by the extension. The heartbeat and the
    // what-changed prompts run through the quest-keeper lane's work type (09_cex3: the process `quest-keeper`).
    if ((item.keeperKind && KEEPER_BOOKKEEPING.has(item.keeperKind)) || item.notificationOf) { return 'the extension\'s own item'; }
    if (item.chatSource || item.status === 'chat' || item.status === 'chat-sent') { return 'a chat send shown in the queue'; }
    if (item.prePrompts?.length || item.followUps?.length) { return 'a prompt with pre-prompts or follow-ups of its own'; }
    if (item.inProcessSlot) { return 'a message in the slot of its lane\'s running process'; }
    const rc = item.repeatCount;
    if (typeof rc === 'string' && rc.trim().endsWith('*')) { return 'a walk'; }
    if ((typeof rc === 'number' && rc > 1) || (typeof rc === 'string' && rc.trim() && !/^(todo|group):/.test(rc.trim()) && Number(rc.trim()) !== 1)) {
        return 'a repeated prompt';
    }
    if (normalizeRun(item.run) === DEFAULT_RUN) { return 'the default lane runs no process'; }
    return undefined;
}

/** The work type category of an item's unit. */
export function itemWorkTypeCategory(item: WorkTypeItem): WorkTypeCategory {
    if (workTypeUnitOf(item).kind !== 'prompt') { return 'todo'; }
    return item.workTypeCategory === 'chatPrompt' ? 'chatPrompt' : 'queuedPrompt';
}

/** What the start does with an item's work type. */
export interface ItemWorkType {
    /** Whether it is applied at all (false: excluded, `reason`). */
    applies: boolean;
    reason?: string;
    category?: WorkTypeCategory;
    /** The process id, or `none`. */
    value?: string;
    /** `pin` for a pinned item, else the resolver's source. */
    source?: 'pin' | ResolvedWorkType['source'];
    group?: string;
    /** Why the value does not fit: the item stops with `error`. */
    invalid?: string;
    /** The run is locked (a user-led process: queued prompts skip their process; a release lane). */
    locked?: string;
    /** A queued prompt in a run following a user-led process: sent plain, the stored value untouched. */
    skippedByLock?: boolean;
}

/** The work type an item gets when it starts (see the module comment). */
export function itemWorkType(item: WorkTypeItem, levels: WorkTypeLevels, ctx: WorkTypeContext): ItemWorkType {
    const excluded = workTypeExclusion(item);
    if (excluded) { return { applies: false, reason: excluded }; }
    const category = itemWorkTypeCategory(item);
    const locked = workTypeLock(levels.run, ctx);
    if (item.workType) {
        const invalid = workTypeInvalid(item.workType, category, levels.run, ctx);
        return { applies: true, category, value: item.workType, source: 'pin', ...(invalid ? { invalid } : {}), ...(locked ? { locked } : {}) };
    }
    const resolved = resolveWorkType(levels, category, category === 'todo' ? ctx : { ...ctx, groupChain: undefined });
    // A run following a user-led process: its prompts are not sent through the prompt process.
    if (category !== 'todo' && locked && !(levels.run && /^rel-/.test(normalizeRun(levels.run)))) {
        return { applies: true, category, value: WORK_TYPE_NONE, source: resolved.source, locked, skippedByLock: true };
    }
    return {
        applies: true, category, value: resolved.value, source: resolved.source,
        ...(resolved.group ? { group: resolved.group } : {}),
        ...(resolved.invalid ? { invalid: resolved.invalid } : {}),
        ...(locked ? { locked } : {}),
    };
}

/** The header line of an item that has not started: `work type: prompt_qa (quest)`; '' when none applies. */
export function itemWorkTypeLine(w: ItemWorkType): string {
    if (!w.applies || w.value === undefined) { return ''; }
    const source = w.source === 'group' && w.group ? `group ${w.group}` : w.source;
    return `work type: ${w.value} (${source})${w.skippedByLock ? ' — skipped: the run follows a user-led process' : ''}${w.invalid ? ` — ${w.invalid}` : ''}`;
}

// ---- the process picker of 02b_rcy4 ------------------------------------------------------------------------------

/** What is queued: its kind, and the mode of the queued unit (else the quest's). */
export interface PickerUnit {
    kind: 'release-todo' | 'group' | 'todo';
    /** The revisioning mode of the queued unit (its own, else its release's), when known. */
    mode?: string;
}

/** The process picker's choice: whether it is shown, what is preselected, what it offers. */
export interface ProcessPickerChoice {
    show: boolean;
    /** Why it is not shown. */
    reason?: string;
    /** The effective work type (a process id or `none`), preselected. */
    preselected: string;
    /** The release-todo, group or todo processes whose input fits the unit and whose modes include its mode. */
    fitting: string[];
    locked?: string;
}

/** The processes that fit what is queued: a todo-execution process of its input kind (a group process also over a single todo) and its mode. */
export function fittingForUnit(unit: PickerUnit, ctx: WorkTypeContext): string[] {
    const mode = unit.mode ?? ctx.questMode;
    const fitting = fittingWorkTypes('todo', undefined, { ...ctx, ...(mode ? { questMode: mode } : {}) });
    return fitting.filter((id) => {
        const def = ctx.processes.find((p) => p.id === id);
        if (!def || !categoriesOf(def).includes('todo-execution')) { return false; }
        const kind = inputKindOf(def);
        return kind === unit.kind || (unit.kind === 'todo' && kind === 'group');
    });
}

/**
 * The process picker for queuing `unit` in run `levels.run`: the effective work type preselected and the fitting
 * processes; not shown in a run whose todo work type is locked, for an item of a process or of the extension, or
 * when no fitting process exists beside the effective one.
 */
export function processPickerChoice(unit: PickerUnit, levels: WorkTypeLevels, ctx: WorkTypeContext, opts: { fromProcess?: boolean } = {}): ProcessPickerChoice {
    const effective = resolveWorkType(levels, 'todo', ctx);
    const fitting = fittingForUnit(unit, ctx);
    const locked = workTypeLock(levels.run, ctx);
    const base = { preselected: effective.value, fitting };
    if (opts.fromProcess) { return { ...base, show: false, reason: 'an item of a process or of the extension' }; }
    if (locked) { return { ...base, show: false, reason: locked, locked }; }
    if (!fitting.some((p) => p !== effective.value)) { return { ...base, show: false, reason: 'no fitting process beside the run\'s work type' }; }
    return { ...base, show: true };
}

/** An agent's pin of a todo, group or release-todo item: a proposal the user decides when it differs from the effective one. */
export function pinIsProposal(item: WorkTypeItem, pin: string, effective: string): boolean {
    return workTypeUnitOf(item).kind !== 'prompt' && pin !== effective;
}

// ---- the group chain -----------------------------------------------------------------------------------------------

/**
 * The groups whose `work_type` a queued todo or group takes, nearest first: the queued unit itself (a group, or a
 * todo naming its own), then the groups it is a member of, then theirs (breadth first, each once). `lookup` answers a
 * todo's `work_type` and the groups it is a member of (`<quest>/<id>` refs, or bare ids of its quest).
 */
export function workTypeGroupChain(
    unit: { quest: string; id: string },
    lookup: (quest: string, id: string) => { work_type?: string; partOf: readonly string[] } | undefined,
): Array<{ id: string; work_type?: string }> {
    const chain: Array<{ id: string; work_type?: string }> = [];
    const seen = new Set<string>();
    let level: Array<{ quest: string; id: string }> = [unit];
    while (level.length && chain.length < 64) {
        const next: Array<{ quest: string; id: string }> = [];
        for (const t of level) {
            const key = `${t.quest}/${t.id}`;
            if (seen.has(key)) { continue; }
            seen.add(key);
            const rec = lookup(t.quest, t.id);
            if (!rec) { continue; }
            chain.push({ id: t.quest === unit.quest ? t.id : key, ...(rec.work_type ? { work_type: rec.work_type } : {}) });
            for (const ref of rec.partOf) {
                const slash = ref.indexOf('/');
                next.push(slash > 0 ? { quest: ref.slice(0, slash), id: ref.slice(slash + 1) } : { quest: t.quest, id: ref });
            }
        }
        level = next;
    }
    return chain;
}

// ---- the work-type line of a run (queue editor, RUNS, PROCESS view) ---------------------------------------------

/** One field of a run's work-type line. */
export interface WorkTypeLineField {
    /** A work-type category, or `deputy` (07_cex4: the deputy setting beside them). */
    category: WorkTypeCategory | 'deputy';
    /** Settable while the line is locked (the deputy setting of a release lane). */
    free?: true;
    label: string;
    value: string;
    /** `run`, `quest`, `default`, `group <id>`, `predefined`. */
    source: string;
    invalid?: string;
}

/** A run's work-type line: one field per category; `locked` makes its pickers read-only. */
export interface WorkTypeLineView {
    run: string;
    fields: WorkTypeLineField[];
    locked?: string;
    /** The `default` lane runs no process: its line shows the quest's values, and its picker sets the quest level. */
    note?: string;
    /** The quest's revisioning mode (06_cex1): what the todo processes must work in. */
    mode?: string;
}

const CATEGORY_LABELS: Record<WorkTypeCategory, string> = { todo: 'Todo', queuedPrompt: 'Queued prompt', chatPrompt: 'Chat prompt' };

/** The line of `run` from tomAi_getWorkType's answer for it (services/workTypeService.ts getWorkType). */
export function workTypeLineView(run: string, answer: { effective?: Partial<Record<WorkTypeCategory, ResolvedWorkType>>; locked?: string; mode?: string | null }): WorkTypeLineView {
    const fields: WorkTypeLineField[] = (['todo', 'queuedPrompt', 'chatPrompt'] as const).flatMap((category) => {
        const r = answer.effective?.[category];
        if (!r) { return []; }
        return [{
            category, label: CATEGORY_LABELS[category], value: r.value,
            source: r.source === 'group' && r.group ? `group ${r.group}` : String(r.source),
            ...(r.invalid ? { invalid: r.invalid } : {}),
        }];
    });
    return {
        run, fields, ...(answer.locked ? { locked: answer.locked } : {}),
        ...(answer.mode ? { mode: answer.mode } : {}),
        ...(normalizeRun(run) === DEFAULT_RUN ? { note: 'the default lane runs no process: the quest\'s work types (set at the quest level)' } : {}),
    };
}
