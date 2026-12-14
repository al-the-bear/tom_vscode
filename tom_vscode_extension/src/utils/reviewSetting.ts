/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Whether a unit of work is reviewed, and the review todo that does it (collab_execution 07_cex9, part reviews § 1–3).
 * Pure.
 *
 * - **The setting** ({@link resolveReviewSetting}): `review`, `no_review` or `default` at each level — the todo, the
 *   group, the release todo in the chain, a running process (its `settings.review`, applied at its run's level while
 *   its item runs), the run (`runs.<run>.review`), the quest (`review.setting` in its configuration layer), the
 *   workspace (`review.setting`). The most specific value that is not `default` wins; none: the built-in — the groups
 *   of a release todo are reviewed, other work not, and a generated wrapper not (DP-1102) — only by default: a wrapper
 *   takes over its todo's own `review` / `no_review` (08_cex14, utils/pseudoWrappers.ts), and a process, run, quest or
 *   workspace value applies to it like to any group. It is resolved when the
 *   group's work starts, never copied.
 * - **The review todo** ({@link planReviewTodo}): one per round, the group's last member (before a merge todo),
 *   numbered after the group's last member so a prefix walk reaches it last, marked `review_round: <n>` and tagged
 *   `review`; role `code_reviewer`; added only while the setting says review and the group has no open review todo.
 *   A group held by another quest (a hold member of a release todo) is reviewed by the quest that runs it, never by
 *   the owner.
 * - **The reviewer's session** ({@link REVIEWER_SESSION}): a fresh session per prompt, based on the quest's informed
 *   session `default@quest-keeper`; the walk and the loop send a review todo in it, whatever session the group's other
 *   members run in.
 */

import { todoIdPrefix } from './todoDestinationPicker';

/** A level's value. */
export type ReviewLevelValue = 'review' | 'no_review' | 'default';

/** Where the effective value comes from. */
export type ReviewSource = 'todo' | 'group' | 'release' | 'process' | 'run' | 'quest' | 'workspace' | 'built-in';

/** The process setting switch (utils/processSettings.ts). */
export const REVIEW_SWITCH = 'review';

/** The levels' values as stored (anything else, `default`, null or unset: the level says nothing). */
export interface ReviewLevels {
    todo?: unknown;
    group?: unknown;
    release?: unknown;
    process?: unknown;
    run?: unknown;
    quest?: unknown;
    workspace?: unknown;
}

/** What the built-in default reads: the unit is a group of a release todo; a wrapper the extension generated. */
export interface ReviewBuiltIn {
    groupOfRelease?: boolean;
    generated?: boolean;
}

/** The effective setting. */
export interface ResolvedReview {
    review: boolean;
    source: ReviewSource;
}

const ORDER: ReadonlyArray<Exclude<ReviewSource, 'built-in'>> = ['todo', 'group', 'release', 'process', 'run', 'quest', 'workspace'];

/** The effective review setting: the most specific level that is not `default`, else the built-in. */
export function resolveReviewSetting(levels: ReviewLevels, builtIn: ReviewBuiltIn = {}): ResolvedReview {
    for (const level of ORDER) {
        const v = levels[level];
        if (v === 'review' || v === 'no_review') { return { review: v === 'review', source: level }; }
    }
    return { review: !!builtIn.groupOfRelease && !builtIn.generated, source: 'built-in' };
}

const SOURCE_WORDS: Record<ReviewSource, string> = {
    todo: 'the todo', group: 'the group', release: 'the release todo', process: 'the process', run: 'the run',
    quest: 'the quest', workspace: 'the workspace', 'built-in': 'the built-in default',
};

/** The item's line: *review: on, from the release todo*. */
export function reviewLine(r: ResolvedReview): string {
    return `review: ${r.review ? 'on' : 'off'}, from ${SOURCE_WORDS[r.source]}`;
}

/** A todo as the review reads it. */
export interface ReviewTodoRecord {
    id: string;
    title?: string;
    status?: string;
    comprised_of?: readonly string[];
    review_round?: unknown;
    rework_round?: unknown;
    generated?: unknown;
    group_kind?: unknown;
    merge_of?: unknown;
    tags?: readonly string[];
}

/** Whether `todo` is a review todo (marked `review_round`). */
export function isReviewTodo(todo: Pick<ReviewTodoRecord, 'review_round'> | undefined): boolean {
    return typeof todo?.review_round === 'number' && todo.review_round > 0;
}

const OPEN = (status: string | undefined): boolean => status !== 'completed' && status !== 'cancelled';

/** What {@link planReviewTodo} decides. */
export type ReviewTodoPlan =
    | { action: 'none'; why: string }
    | { action: 'add'; todo: Record<string, unknown>; comprisedOf: string[] };

/** Where the plan's numbers and texts come from. */
export interface ReviewPlanContext {
    /** The quest that runs the group (the walk's, the loop's). */
    quest: string;
    /** The quest whose file holds the group's record. */
    groupQuest: string;
    /** The resolved setting. */
    setting: ResolvedReview;
    /** The date code of new ids (utils/idPrefix.ts). */
    dateCode: string;
    /** Whether a todo id is taken in the group's quest. */
    taken?: (id: string) => boolean;
    /** Whether a member is the group's merge todo (it stays last). */
    isMerge?: (member: ReviewTodoRecord) => boolean;
}

/** The stem of a group id for the review todo's id: its descriptive tail, at most three words. */
export function groupStem(groupId: string): string {
    const dash = groupId.indexOf('-');
    const tail = dash >= 0 ? groupId.slice(dash + 1) : groupId;
    return tail.split('-').filter(Boolean).slice(0, 3).join('-') || 'group';
}

/**
 * The review todo of `group` (with its members' records, in `comprised_of` order), or why none is added: the setting
 * says no review, the group is held by another quest, it is a release todo or a release phase (their groups are
 * reviewed), or it has an open review todo. The new todo is numbered after the group's last numbered member
 * (`<prefix><n+1>_<date code>-review<round>-<stem>`), round one more than the group's last review, and placed last —
 * before a merge todo.
 */
export function planReviewTodo(group: ReviewTodoRecord, members: readonly ReviewTodoRecord[], ctx: ReviewPlanContext): ReviewTodoPlan {
    if (!ctx.setting.review) { return { action: 'none', why: `no review (${reviewLine(ctx.setting)})` }; }
    if (group.status === 'cancelled' || group.status === 'failed' || group.status === 'completed') { return { action: 'none', why: `the group ${group.id} is ${group.status}` }; }
    if (ctx.groupQuest !== ctx.quest) { return { action: 'none', why: `the group ${group.id} is held by the quest ${ctx.groupQuest}, which reviews it when it runs it` }; }
    if (group.group_kind === 'release' || group.group_kind === 'release_phase') { return { action: 'none', why: `${group.id} is a ${String(group.group_kind)}: its groups are reviewed` }; }
    const reviews = members.filter(isReviewTodo);
    const open = reviews.find((r) => OPEN(r.status));
    if (open) { return { action: 'none', why: `the group has the open review todo ${open.id}` }; }
    const round = reviews.reduce((n, r) => Math.max(n, Number(r.review_round)), 0) + 1;
    const prefix = members.map((m) => todoIdPrefix(m.id)).find((p) => p) ?? todoIdPrefix(group.id) ?? '';
    const numbers = members.map((m) => (prefix && todoIdPrefix(m.id) === prefix ? Number(/^[0-9]*[^0-9]*([0-9]+)/.exec(m.id)?.[1]) : NaN)).filter((n) => Number.isFinite(n));
    let n = (numbers.length ? Math.max(...numbers) : 0) + 1;
    const stem = groupStem(group.id);
    const idOf = (k: number): string => `${prefix || `${group.id.split('_')[0]}_`}${k}_${ctx.dateCode}-review${round}-${stem}`;
    while (ctx.taken?.(idOf(n))) { n++; }
    const id = idOf(n);
    const todo: Record<string, unknown> = {
        id,
        title: `Review round ${round} of ${group.id}${group.title ? ` (${group.title})` : ''}`,
        status: 'not-started',
        priority: 'high',
        role: 'code_reviewer',
        review_round: round,
        tags: ['review'],
        description: reviewTodoDescription(group, round),
    };
    const ids = members.map((m) => m.id);
    const merge = members.findIndex((m) => ctx.isMerge?.(m));
    const comprisedOf = merge >= 0 ? [...ids.slice(0, merge), id, ...ids.slice(merge)] : [...ids, id];
    return { action: 'add', todo, comprisedOf };
}

/** The generated description of a review todo: the group, the round, the tools, the checklist; no member texts. */
export function reviewTodoDescription(group: Pick<ReviewTodoRecord, 'id' | 'title'>, round: number): string {
    return [
        `Review round ${round} of the group ${group.id}${group.title ? ` (${group.title})` : ''}: judge the group's finished work, not the conversation that made it.`,
        '',
        `- Read the group's members, the change since the group started and the earlier rounds with \`tomAi_getReviewContext {groupId: "${group.id}"}\`.`,
        '- Go through the reviewer\'s checklist (the role `code_reviewer`): completeness, correctness and quality, analysis, tests, documentation, scope, commits.',
        `- Record the verdict with \`tomAi_recordReview {groupId: "${group.id}", round: ${round}, verdict, checks, findings}\`: it writes the review file and completes this todo; a failed round files the rework.`,
        '',
        'DONE WHEN the verdict of this round is recorded.',
    ].join('\n');
}

/** The prompt of the review item queued after a single todo whose review is on. */
export function singleTodoReviewText(todo: Pick<ReviewTodoRecord, 'id' | 'title'>, quest: string, r: ResolvedReview): string {
    return [
        `**Review** — the todo ${todo.id}${todo.title ? ` (${todo.title})` : ''} of quest ${quest} has been worked; review it (${reviewLine(r)}).`,
        '',
        `- Read the todo, its change and the earlier rounds with \`tomAi_getReviewContext {todoId: "${todo.id}"}\`.`,
        '- Go through the reviewer\'s checklist (the role `code_reviewer`): completeness, correctness and quality, analysis, tests, documentation, scope, commits.',
        `- Record the verdict with \`tomAi_recordReview {todoId: "${todo.id}", round: 1, verdict, checks, findings}\`.`,
    ].join('\n');
}

/** The reviewer's session: fresh for every prompt, based on the quest's informed session (caf IDEA-10). */
export const REVIEWER_SESSION = { name: 'reviewer', basedOn: 'default@quest-keeper', mode: 'per-prompt' as const };

/** The reviewer's session of run `run`: `reviewer@<run>`. */
export function reviewerSessionName(run: string | undefined): string {
    return `${REVIEWER_SESSION.name}@${run && run.trim() ? run.trim() : 'default'}`;
}

/** Whether `session` is a run's reviewer session. */
export function isReviewerSession(session: string | undefined): boolean {
    return !!session && (session === REVIEWER_SESSION.name || session.startsWith(`${REVIEWER_SESSION.name}@`));
}

/** The role a review runs as. */
export const REVIEWER_ROLE = 'code_reviewer';
