/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The group walk's stages and a todo's finished prompt (collab_execution part process-inputs, 04_cex1). A GROUP item
 * runs in three stages:
 *
 * - **Group start**: the group todo is sent first — its description and `guidelines_text`, with the aspects of the
 *   *group start* stage (`prompt.stage: group-start`); its answer is recorded as the group's `last_answer`. Nothing
 *   is sent when the group has neither text nor a group-start aspect.
 * - **The members**, in the walk order (utils/todoWalkOrder.ts), each with `prompt.stage: group-member`.
 * - **Group end**: the group-finished prompt — `on_done.finished_prompt` with the aspects of the *group end* stage —
 *   sent even when the field is empty, unless the group-end aspect is empty too.
 *
 * A todo's own `on_done.finished_prompt` is queued in the same quest and run directly after the todo. Inside a process
 * the start and the end are the group process's own steps, so a process item sends no stages.
 *
 * Pure.
 */

/** `prompt.stage`: a single todo, a group's member, its start or its end; '' for any other prompt. */
export type PromptStage = 'todo' | 'group-member' | 'group-start' | 'group-end' | '';

/** What a stage item is. `todo-finished` is a todo's finished prompt (its stage fact: `todo`). */
export type WalkStageKind = 'group-start' | 'group-end' | 'todo-finished';

/** A stage item's mark: its kind and the todo it belongs to. */
export interface WalkStage {
    kind: WalkStageKind;
    quest: string;
    todo: string;
}

/** What a GROUP item has done of its stages: the start, the end, the todos whose finished prompt it queued. */
export interface WalkStagesDone {
    start?: true;
    end?: true;
    finished?: string[];
}

/** The todo fields the stages read. */
export interface StageTodo {
    id: string;
    title?: string;
    description?: string;
    guidelines_text?: string;
    on_done?: { finished_prompt?: string };
}

/** The group start's prompt, or undefined when there is nothing to send (no text and no group-start aspect). */
export function groupStartText(group: StageTodo, quest: string, hasStartAspect: boolean): string | undefined {
    const description = group.description?.trim() ?? '';
    const guidelines = group.guidelines_text?.trim() ?? '';
    if (!description && !guidelines && !hasStartAspect) { return undefined; }
    return [
        `**Group start** — the group ${group.id}${group.title ? ` (${group.title})` : ''} of quest ${quest}. Its members are walked after this prompt, one prompt each.`,
        ...(description ? ['', description] : []),
        ...(guidelines ? ['', '## The group\'s guidelines', '', guidelines] : []),
    ].join('\n');
}

/** The group end's prompt, or undefined when there is nothing to send (no finished prompt and no group-end aspect). */
export function groupEndText(group: StageTodo, quest: string, hasEndAspect: boolean): string | undefined {
    const finished = group.on_done?.finished_prompt?.trim() ?? '';
    if (!finished && !hasEndAspect) { return undefined; }
    return [
        `**Group end** — every member of the group ${group.id}${group.title ? ` (${group.title})` : ''} of quest ${quest} has been walked.`,
        ...(finished ? ['', finished] : []),
    ].join('\n');
}

/** A todo's finished prompt, or undefined when it has none. */
export function todoFinishedText(todo: StageTodo, quest: string): string | undefined {
    const finished = todo.on_done?.finished_prompt?.trim() ?? '';
    if (!finished) { return undefined; }
    return [`**Todo finished** — ${todo.id}${todo.title ? ` (${todo.title})` : ''} of quest ${quest} is completed.`, '', finished].join('\n');
}

/**
 * The `prompt.stage` of a queue send: a stage item's own stage, a GROUP walk's member, a single todo (a TODO item, a
 * prefix walk's todo, a todo's finished prompt), else ''.
 */
export function promptStageOf(item: { walkStage?: WalkStage; repeatCount?: unknown }, todoId: string | undefined): PromptStage {
    if (item.walkStage) { return item.walkStage.kind === 'todo-finished' ? 'todo' : item.walkStage.kind; }
    if (!todoId) { return ''; }
    return typeof item.repeatCount === 'string' && item.repeatCount.startsWith('group:') ? 'group-member' : 'todo';
}

const STAGE_KINDS: readonly WalkStageKind[] = ['group-start', 'group-end', 'todo-finished'];

/** A stage item's mark as its entry file holds it (`walk-stage`); undefined when malformed. */
export function parseWalkStage(raw: unknown): WalkStage | undefined {
    if (!raw || typeof raw !== 'object') { return undefined; }
    const r = raw as Record<string, unknown>;
    if (!STAGE_KINDS.includes(r.kind as WalkStageKind) || typeof r.quest !== 'string' || !r.quest || typeof r.todo !== 'string' || !r.todo) { return undefined; }
    return { kind: r.kind as WalkStageKind, quest: r.quest, todo: r.todo };
}

/** What a walk did of its stages as its entry file holds it (`walk-stages-done`); undefined when empty. */
export function parseWalkStagesDone(raw: unknown): WalkStagesDone | undefined {
    if (!raw || typeof raw !== 'object') { return undefined; }
    const r = raw as Record<string, unknown>;
    const finished = Array.isArray(r.finished) ? r.finished.filter((x): x is string => typeof x === 'string' && x !== '') : [];
    const out: WalkStagesDone = {
        ...(r.start === true ? { start: true as const } : {}),
        ...(r.end === true ? { end: true as const } : {}),
        ...(finished.length ? { finished } : {}),
    };
    return Object.keys(out).length ? out : undefined;
}
