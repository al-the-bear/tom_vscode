/**
 * The work type applied when a queue item starts (collab_execution 05_cex3; utils/workTypeItems.ts decides it):
 *
 * - a TODO or GROUP item whose todo work type is a process becomes a process item on its todo (a single todo under a
 *   group process gets its wrapper when the process item starts, 04_cex6);
 * - a queued prompt (or a chat panel Send routed through the queue) whose prompt work type is a process becomes a
 *   process item on a prompt todo (utils/promptTodos.ts) holding its text, the process's input;
 * - `none`, an excluded item, or a prompt in a run following a user-led process: the item runs as it is;
 * - an invalid work type: the item stops with `error` and a USER NOTIFICATIONS entry.
 *
 * Looked up once: `workTypeApplied` records what was done, so a resend keeps it. vscode-free: the settings, the todos
 * and the prompt todo's file come in as ports.
 */

/* eslint-disable @typescript-eslint/naming-convention -- `work_type`: the todo schema's YAML key */

import { itemWorkType, workTypeGroupChain, workTypeUnitOf, type ItemWorkType, type WorkTypeItem } from '../utils/workTypeItems';
import { WORK_TYPE_NONE, type WorkTypeContext, type WorkTypeProcess, type WorkTypeSettings } from '../utils/workType';
import { normalizeRun } from '../utils/processRuns';
import type { QueuedProcess } from '../utils/processItem';
import { describeSource, type ResolvedRevisioningMode } from '../utils/revisioningMode';

export interface WorkTypeStartPorts {
    processes(): readonly WorkTypeProcess[];
    questMode(quest: string): string | undefined;
    laneProcesses(run: string): readonly string[];
    runWorkType(run: string): WorkTypeSettings | undefined;
    questWorkType(quest: string): WorkTypeSettings | undefined;
    /** A todo's `work_type` and the groups it is a member of; undefined when it does not exist. */
    todo(quest: string, id: string): { work_type?: string; partOf: readonly string[] } | undefined;
    /** Put `prompt` into a prompt todo of the item's session; answers its id. */
    createPromptTodo(itemId: string, prompt: string, session: string | undefined): string;
    /** A USER NOTIFICATIONS entry. */
    notify(title: string, message: string): void;
    /**
     * The revisioning mode of a queued todo or group in `run` (06_cex1, utils/revisioningMode.ts): its release todo's,
     * its group's, its own, else the quest's. Unset: the quest's mode.
     */
    unitMode?(quest: string, unit: { kind: 'todo' | 'group'; id: string }, run: string): Pick<ResolvedRevisioningMode, 'mode' | 'source' | 'from'>;
}

/** An item's work type does not fit: the item stops with `error`, not retried (the same start would fail the same way). */
export class InvalidWorkTypeError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'InvalidWorkTypeError';
    }
}

/**
 * A unit's revisioning mode stops it before it starts (06_cex1): a release-branch mode outside every release, or a
 * process that does not work in the unit's mode. Not retried, as an invalid work type.
 */
export class RevisioningModeError extends InvalidWorkTypeError {
    constructor(message: string) {
        super(message);
        this.name = 'RevisioningModeError';
    }
}

/** What the start does. */
export type WorkTypeStart =
    | { kind: 'plain'; applied?: string; work: ItemWorkType }
    | { kind: 'process'; process: QueuedProcess; applied: string; work: ItemWorkType; promptTodo?: string }
    | { kind: 'error'; message: string; work: ItemWorkType };

/** The item as the start reads it. */
export interface WorkTypeStartItem extends WorkTypeItem {
    id: string;
    originalText: string;
    session?: string;
    workTypeApplied?: string;
}

/** The levels and context of `item` in `quest`. */
export function workTypeOfItem(ports: Omit<WorkTypeStartPorts, 'createPromptTodo' | 'notify'>, item: WorkTypeStartItem, quest: string): ItemWorkType {
    const run = normalizeRun(item.run);
    const unit = workTypeUnitOf(item);
    // The unit's own mode (06_cex1): its release todo's, its group's, its own, else the quest's.
    const own = unit.kind !== 'prompt' && ports.unitMode ? ports.unitMode(unit.quest, { kind: unit.kind, id: unit.id }, run) : undefined;
    const mode = own?.mode ?? ports.questMode(quest);
    const ctx: WorkTypeContext = {
        processes: ports.processes(),
        ...(mode ? { questMode: mode } : {}),
        ...(own && own.source !== 'quest' && own.source !== 'default' ? { modeLabel: `unit's mode (${describeSource(own)})` } : {}),
        laneProcesses: ports.laneProcesses(run),
        ...(unit.kind !== 'prompt' ? { groupChain: workTypeGroupChain(unit, (q, id) => ports.todo(q, id)) } : {}),
    };
    const runSettings = ports.runWorkType(run);
    return itemWorkType(item, { run, ...(runSettings ? { runSettings } : {}), quest: ports.questWorkType(quest) ?? {} }, ctx);
}

/** What `item` becomes as it starts (see the module comment); `kind: 'plain'` without `applied` when nothing is looked up. */
export function startWithWorkType(ports: WorkTypeStartPorts, item: WorkTypeStartItem, quest: string): WorkTypeStart {
    const work = workTypeOfItem(ports, item, quest);
    if (!work.applies || item.workTypeApplied) { return { kind: 'plain', work }; }
    if (work.invalid) {
        const message = `Work type ${work.value} (${work.source}) of item ${item.id}: ${work.invalid}`;
        ports.notify('Queue item stopped: invalid work type', `${message}. Pin another work type or change the ${work.source === 'pin' ? 'pin' : `${work.source} level`}, then reset the item.`);
        return { kind: 'error', message, work };
    }
    if (work.skippedByLock) { return { kind: 'plain', applied: 'skipped', work }; }
    if (!work.value || work.value === WORK_TYPE_NONE) { return { kind: 'plain', applied: WORK_TYPE_NONE, work }; }
    const unit = workTypeUnitOf(item);
    if (unit.kind !== 'prompt') {
        return { kind: 'process', process: { id: work.value, todo: `${unit.quest}/${unit.id}` }, applied: work.value, work };
    }
    const promptTodo = ports.createPromptTodo(item.id, item.originalText, item.session);
    return {
        kind: 'process',
        process: { id: work.value, todo: `${quest}/${promptTodo}`, input: { kind: 'prompt', text: item.originalText } },
        applied: work.value, work, promptTodo,
    };
}

/** The ports a pin check needs: the start's lookups and the user's picker. */
export interface WorkTypePinPorts extends Omit<WorkTypeStartPorts, 'createPromptTodo' | 'notify'> {
    /** The user picks a value (undefined: dismissed). No deadline. */
    pick(o: { title: string; prompt: string; items: Array<{ label: string; value: string; description?: string }> }): Promise<string | undefined>;
}

export type WorkTypePinCheck =
    | { ok: true; value: string; proposal?: string; asked?: boolean }
    | { ok: false; code: 'workTypeNotApplied' | 'invalidWorkType' | 'declined'; error: string; fitting?: string[] };

/**
 * A pin given through the queue tools or the edit form, checked against the item it goes on: refused where the work
 * type is not looked up (`reason`) and where it does not fit. An agent's pin of a TODO or GROUP item that differs from
 * the effective work type is a proposal: the user picks (the proposal first, the effective one, the fitting processes
 * and `none`; no deadline).
 */
export async function checkWorkTypePin(ports: WorkTypePinPorts, item: WorkTypeStartItem, quest: string, pin: string, by: 'agent' | 'user'): Promise<WorkTypePinCheck> {
    const value = pin.trim();
    const effective = workTypeOfItem(ports, { ...item, workType: undefined, workTypeApplied: undefined }, quest);
    if (!effective.applies) { return { ok: false, code: 'workTypeNotApplied', error: `No work type is looked up for this item (${effective.reason}): a pin does nothing here.` }; }
    const pinned = workTypeOfItem(ports, { ...item, workType: value, workTypeApplied: undefined }, quest);
    if (pinned.invalid) { return { ok: false, code: 'invalidWorkType', error: `${pinned.invalid}; nothing was written.` }; }
    const unit = workTypeUnitOf(item);
    if (by === 'user' || unit.kind === 'prompt' || value === effective.value) { return { ok: true, value }; }
    const fitting = ports.processes().map((p) => p.id).filter((id) => id !== value && id !== effective.value
        && !workTypeOfItem(ports, { ...item, workType: id, workTypeApplied: undefined }, quest).invalid);
    const options = [value, ...(effective.value && effective.value !== value ? [effective.value] : []), ...fitting, ...(value !== WORK_TYPE_NONE && effective.value !== WORK_TYPE_NONE ? [WORK_TYPE_NONE] : [])];
    const picked = await ports.pick({
        title: `Work type of the ${unit.kind} item ${unit.id}`,
        prompt: `An agent proposes ${value} for ${unit.kind} ${unit.id} (its work type now: ${effective.value}, from the ${effective.source}). Pick the process it runs with.`,
        items: options.map((o) => ({ label: o, value: o, ...(o === value ? { description: 'proposed' } : o === effective.value ? { description: `now (${effective.source})` } : {}) })),
    });
    if (picked === undefined) { return { ok: false, code: 'declined', error: `The user kept ${effective.value}: the item was not pinned.` }; }
    return { ok: true, value: picked, proposal: value, asked: true };
}
