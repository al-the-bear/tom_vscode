/**
 * The live lookups of the revisioning mode (collab_execution 06_cex1; utils/revisioningMode.ts): a queued unit's mode
 * read from the quest's todos and its configuration. Shared by the tools (tools/revisioning-mode-tools.ts), the prompt
 * queue's start (managers/promptQueueManager.ts), the work type's start ports (tools/workTypeStartLive.ts) and the
 * `when:` conditions of a queued process (services/queuedProcessLive.ts).
 */

/* eslint-disable @typescript-eslint/naming-convention -- `revisioning_mode`, `group_kind`: the todo schema's YAML keys */

import { findTodoRecordById, todoPartOf } from '../managers/questTodoManager';
import { readQuestRevisioningMode } from '../managers/extensionConfigStore';
import { modeChainOf, resolveRevisioningMode, type ModeTodo, type ResolvedRevisioningMode } from '../utils/revisioningMode';

/** A todo of `quest` as the mode resolver reads it, with the groups it is a member of; undefined when it does not exist. */
export function liveModeTodo(quest: string, id: string): (ModeTodo & { partOf: readonly string[] }) | undefined {
    const t = findTodoRecordById(quest, id);
    if (!t) { return undefined; }
    const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const mode = text(t.revisioningMode);
    const kind = text(t.groupKind);
    const release = text(t.release);
    // The resolver's todo is the file form (utils/revisioningMode.ts).
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML keys
    return { id: t.id, ...(mode ? { revisioning_mode: mode } : {}), ...(kind ? { group_kind: kind } : {}), ...(release ? { release } : {}), partOf: todoPartOf(quest, id) };
}

/**
 * The mode of a queued unit of `quest`: the todo `id` queued as a single todo (`todo`) or as a group (`group`; a todo
 * with status `group` is one), in run `run`.
 */
export function liveUnitMode(quest: string, unit: { kind: 'todo' | 'group'; id: string }, run?: string): ResolvedRevisioningMode {
    const { todo, chain } = modeChainOf({ quest, id: unit.id }, liveModeTodo);
    return resolveRevisioningMode({ kind: unit.kind, ...(todo ? { todo } : {}), chain }, readQuestRevisioningMode(quest), run);
}

/**
 * The mode of the todo a process item runs on (`quest/id`): a group (status `group`) as a group, else as a todo; a
 * prompt todo (no todo of the quest) takes the quest's mode.
 */
export function liveProcessTodoMode(quest: string, id: string, run?: string): ResolvedRevisioningMode {
    const t = findTodoRecordById(quest, id);
    const isGroup = t?.status === 'group' || (t?.comprisedOf?.length ?? 0) > 0;
    return t ? liveUnitMode(quest, { kind: isGroup ? 'group' : 'todo', id }, run) : liveQuestUnitMode(quest, run);
}

/** The mode of a queued prompt (no todo): the quest's, with the release of a release run. */
export function liveQuestUnitMode(quest: string, run?: string): ResolvedRevisioningMode {
    return resolveRevisioningMode({ kind: 'prompt' }, readQuestRevisioningMode(quest), run);
}
