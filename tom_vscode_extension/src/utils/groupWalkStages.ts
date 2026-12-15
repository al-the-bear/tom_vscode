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
 * A todo's own `on_done.finished_prompt` is sent in the same item directly after the todo. Inside a process the start
 * and the end are the group process's own steps, so a process item sends no stages.
 *
 * The walk item sends its stages itself (walkstages1), as it sends its pre-prompts and follow-ups: each is a
 * {@link WalkStageRun} of the item — the text sent, its answer (a chip in the queue editor) — and the item stays
 * `sending` through them, so nothing of its lane comes between. A single todo's review (07_cex9) is its item's last
 * stage, sent with the reviewer's role in the reviewer's session. Stage items (`walkStage`) of an older build still run
 * as they are.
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

/** What a GROUP item has done of its stages: the start, the end, the todos whose finished prompt it sent, the review. */
export interface WalkStagesDone {
    start?: true;
    end?: true;
    finished?: string[];
    /** A single todo's review stage was sent (07_cex9). */
    review?: true;
}

/** A stage the walk item sends itself (walkstages1): its start, a todo's finished prompt, its end, a single todo's review. */
export type WalkStageRunKind = WalkStageKind | 'review';

/** One stage the walk item sent: what, for which todo, the text, its answer; a review stage's role and session. */
export interface WalkStageRun {
    kind: WalkStageRunKind;
    quest: string;
    /** The group (start, end) or the todo (finished prompt, review) it belongs to. */
    todo: string;
    /** The text as sent. */
    text: string;
    /** When it was sent (ISO). */
    at: string;
    answerText?: string;
    answeredAt?: string;
    /** A review stage: the role it runs as. */
    role?: string;
    /** A review stage: the session it runs in. */
    session?: string;
}

/** A stage's chip label: `group start`, `finished: <todo>`, `group end`, `review: <todo>`. */
export function walkStageLabel(run: Pick<WalkStageRun, 'kind' | 'todo'>): string {
    switch (run.kind) {
        case 'group-start': return 'group start';
        case 'group-end': return 'group end';
        case 'todo-finished': return `finished: ${run.todo}`;
        case 'review': return `review: ${run.todo}`;
    }
}

/**
 * The stage mark a stage run stands for (the todo context, the aspect chain, `prompt.stage`): its start and end as they
 * are; a finished prompt and a review as a prompt about their todo (`todo-finished`).
 */
export function stageMarkOf(run: Pick<WalkStageRun, 'kind' | 'quest' | 'todo'>): WalkStage {
    return { kind: run.kind === 'review' ? 'todo-finished' : run.kind, quest: run.quest, todo: run.todo };
}

const RUN_KINDS: readonly WalkStageRunKind[] = ['group-start', 'group-end', 'todo-finished', 'review'];

/** The walk item's stage runs as its entry file holds them (`walk-stage-runs`); undefined when none or malformed. */
export function parseWalkStageRuns(raw: unknown): WalkStageRun[] | undefined {
    if (!Array.isArray(raw)) { return undefined; }
    const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
    const runs = raw.flatMap((r): WalkStageRun[] => {
        if (!r || typeof r !== 'object') { return []; }
        const o = r as Record<string, unknown>;
        if (!RUN_KINDS.includes(o.kind as WalkStageRunKind) || !str(o.quest) || !str(o.todo) || typeof o.text !== 'string' || !str(o.at)) { return []; }
        return [{
            kind: o.kind as WalkStageRunKind, quest: o.quest as string, todo: o.todo as string, text: o.text, at: o.at as string,
            ...(typeof o.answer === 'string' ? { answerText: o.answer } : {}),
            ...(str(o['answered-at']) ? { answeredAt: o['answered-at'] as string } : {}),
            ...(str(o.role) ? { role: o.role as string } : {}),
            ...(str(o.session) ? { session: o.session as string } : {}),
        }];
    });
    return runs.length ? runs : undefined;
}

/** The stage runs as the entry file writes them. */
export function walkStageRunsToYaml(runs: readonly WalkStageRun[]): Array<Record<string, unknown>> {
    return runs.map((r) => ({
        kind: r.kind, quest: r.quest, todo: r.todo, text: r.text, at: r.at,
        ...(r.answerText !== undefined ? { answer: r.answerText } : {}),
        ...(r.answeredAt ? { 'answered-at': r.answeredAt } : {}),
        ...(r.role ? { role: r.role } : {}),
        ...(r.session ? { session: r.session } : {}),
    }));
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
        ...(r.review === true ? { review: true as const } : {}),
    };
    return Object.keys(out).length ? out : undefined;
}
