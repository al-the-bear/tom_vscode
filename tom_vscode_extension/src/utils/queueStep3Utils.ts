import { groupWalkOrder, phaseWaitReason, type WalkRecord } from './todoWalkOrder';

export interface RepeatDecision {
    shouldRepeat: boolean;
    nextRepeatIndex: number;
    progressLabel: string;
}

export interface RepetitionAffixInput {
    originalText: string;
    repeatPrefix?: string;
    repeatSuffix?: string;
    repeatCount?: number | string;
    repeatIndex?: number;
}

/**
 * Compute repeat decision. repeatCount can be a number or a string.
 * If string, expects caller to have already resolved it via resolveRepeatCount().
 */
export function computeRepeatDecision(input: { repeatCount?: number | string; repeatIndex?: number }, resolvedCount?: number): RepeatDecision {
    // If resolvedCount is provided, use it; otherwise try to parse repeatCount directly
    let repeatCount: number;
    if (resolvedCount !== undefined) {
        repeatCount = Math.max(1, Math.round(resolvedCount));
    } else if (typeof input.repeatCount === 'number') {
        repeatCount = Math.max(1, Math.round(input.repeatCount || 1));
    } else {
        // String value - try to parse as number, default to 1
        const parsed = parseInt(String(input.repeatCount || '1'), 10);
        repeatCount = Math.max(1, isNaN(parsed) ? 1 : parsed);
    }
    const repeatIndex = Math.max(0, Math.round(input.repeatIndex || 0));
    if (repeatCount <= 1) {
        return {
            shouldRepeat: false,
            nextRepeatIndex: repeatIndex,
            progressLabel: '1/1',
        };
    }

    // repeatCount is total number of sends (including the original)
    // repeatIndex is 0-based: first send is index 0
    // shouldRepeat is true if we haven't yet reached the target count
    const currentSendNumber = repeatIndex + 1; // 1-based send number
    const shouldRepeat = currentSendNumber < repeatCount;
    const nextRepeatIndex = repeatIndex + 1;
    return {
        shouldRepeat,
        nextRepeatIndex,
        progressLabel: `${currentSendNumber}/${repeatCount}`,
    };
}

export function shouldAutoPauseOnEmpty(autoSendEnabled: boolean, pendingCount: number, autoPauseEnabled = true): boolean {
    return autoPauseEnabled && autoSendEnabled && pendingCount <= 0;
}

/** What happens to the queue once an item has finished its last stage. */
export interface QueueAdvanceDecision {
    /** Start the next pending item. */
    advance: boolean;
    /** Flip auto-send off and persist the setting. */
    disableAutoSend: boolean;
}

/**
 * Decide whether the queue moves on after a completed item.
 *
 * There are two independent reasons not to: the queue is paused
 * (`autoSendEnabled` off), or the item carries the per-item "pause after
 * this" flag. Both are answered here rather than at the call sites, because
 * answering them separately is precisely how the queue used to keep running
 * while paused — the Anthropic completion tails checked the flag but not the
 * toggle. One question, one answer, one place.
 *
 * `disableAutoSend` is the flag's side effect: pausing via `pauseAfter` puts
 * the queue in the same visible, reload-surviving state as pausing by hand,
 * instead of a silent one-off skip.
 */
export function decideAdvanceAfterCompletion(
    pauseAfter: boolean | undefined,
    autoSendEnabled: boolean,
): QueueAdvanceDecision {
    if (pauseAfter) {
        return { advance: false, disableAutoSend: autoSendEnabled };
    }
    return { advance: autoSendEnabled, disableAutoSend: false };
}

/**
 * Normalize a repeat-count value coming from a UI/webview input into the shape
 * the queue persists.
 *
 * Non-numeric strings — chat-variable names and `prefix*` patterns (e.g.
 * `dsa*`) — are preserved **verbatim** so they resolve at processing time
 * (see {@link resolveTodoPrefixRepeatCount} and the manager's
 * `resolveStableRepeatCount`). Numbers and purely-numeric strings are coerced
 * to a non-negative integer. Anything else falls back to `0`.
 *
 * Extracted so every enqueue entry point (chat panel, queue editor, …) shares
 * one rule; coercing `Number('dsa*')` at enqueue previously produced `NaN` and
 * silently dropped the variable before the deferred resolver ever saw it.
 */
export function normalizeRepeatCountInput(value: number | string | undefined): number | string {
    if (typeof value === 'string' && !/^[0-9]+$/.test(value)) {
        return value;
    }
    if (typeof value === 'number' || typeof value === 'string') {
        return Math.max(0, Math.round(Number(value) || 0));
    }
    return 0;
}

/**
 * How editable a queue item's repeat controls are, keyed on its status.
 *
 * - `full`     — every repeat field (counters + prefix/suffix).
 *                Applies while the item is still ahead of dispatch.
 * - `counters` — only the loop counters (main + template repeat count and
 *                current index). Applies while the item is in flight so the
 *                user can steer a running loop; the change takes effect on the
 *                next repetition. Structural fields (prefix/suffix)
 *                are frozen for the run.
 * - `none`     — terminal / non-editable.
 */
export type RepeatEditMode = 'full' | 'counters' | 'none';

export function computeRepeatEditability(status: string): RepeatEditMode {
    if (status === 'staged' || status === 'pending') { return 'full'; }
    if (status === 'sending' || status === 'waiting') { return 'counters'; }
    return 'none';
}

/**
 * The repeat fields a queue item exposes to editing. Structurally a subset of
 * `QueuedPrompt`, kept vscode-free so the edit logic is unit-testable.
 */
export interface RepeatEditTarget {
    repeatCount?: number | string;
    resolvedRepeatCount?: number;
    repeatIndex?: number;
    repeatPrefix?: string;
    repeatSuffix?: string;
    templateRepeatCount?: number | string;
    templateRepeatIndex?: number;
}

/** The patch shape accepted by `updateItemRepeat` messages. */
export interface RepeatEditPatch {
    repeatCount?: number | string;
    repeatIndex?: number;
    repeatPrefix?: string;
    repeatSuffix?: string;
    templateRepeatCount?: number | string;
    templateRepeatIndex?: number;
}

/**
 * Apply a repeat-field patch to a queue item, honouring the editability `mode`.
 *
 * The counter fields (main/template repeat count + current index) are applied
 * in both `full` and `counters` mode — this is what lets a *sending* item's
 * index and template counters be steered mid-loop, and what makes a *pending*
 * item's status-bar inputs actually stick (both were silently dropped before,
 * because the old gate only wrote counters for `staged`). The structural fields
 * (prefix/suffix) are applied only in `full` mode; `none` is a
 * no-op. Mutates `target` in place; pure otherwise.
 */
export function applyRepeatEditToItem(target: RepeatEditTarget, patch: RepeatEditPatch, mode: RepeatEditMode): void {
    if (mode === 'none') { return; }

    if (patch.repeatCount !== undefined) {
        // Accept both number and string (variable name); either way the cached
        // resolved value is stale and must be recomputed on next dispatch.
        if (typeof patch.repeatCount === 'string' && isNaN(parseInt(patch.repeatCount, 10))) {
            target.repeatCount = patch.repeatCount;
        } else {
            target.repeatCount = Math.max(0, Math.round(typeof patch.repeatCount === 'string' ? parseInt(patch.repeatCount, 10) || 0 : patch.repeatCount || 0));
        }
        target.resolvedRepeatCount = undefined;
    }
    if (patch.repeatIndex !== undefined) {
        target.repeatIndex = Math.max(0, Math.round(patch.repeatIndex || 0));
    }
    if (patch.templateRepeatCount !== undefined) {
        if (typeof patch.templateRepeatCount === 'string' && isNaN(parseInt(patch.templateRepeatCount, 10))) {
            target.templateRepeatCount = patch.templateRepeatCount;
        } else {
            const val = typeof patch.templateRepeatCount === 'string' ? parseInt(patch.templateRepeatCount, 10) || 0 : patch.templateRepeatCount || 0;
            target.templateRepeatCount = val > 0 ? val : undefined;
        }
    }
    if (patch.templateRepeatIndex !== undefined) {
        // 0-based — clamped non-negative. The dispatcher's computeRepeatDecision
        // decides whether the item is still in range vs templateRepeatCount.
        target.templateRepeatIndex = Math.max(0, Math.round(patch.templateRepeatIndex || 0));
    }

    if (mode !== 'full') { return; }

    if (patch.repeatPrefix !== undefined) {
        target.repeatPrefix = patch.repeatPrefix;
    }
    if (patch.repeatSuffix !== undefined) {
        target.repeatSuffix = patch.repeatSuffix;
    }
}

/** The subset of a quest todo the `prefix*` iteration needs. */
export interface TodoIterationSource {
    id: string;
    status?: string;
    title?: string;
    /** The todo is the user's to do (`user_action: true`): the walk passes it. */
    userAction?: boolean;
    /**
     * A manual repeated todo waiting to be repeated (`waiting-for-repeat`,
     * `repeat.rule: manual`) that this walk has not run yet: the walk runs it
     * as it runs a `not-started` one. Set by the caller, which knows what the
     * walk ran ({@link walkableRepeatIds}).
     */
    walkableRepeat?: boolean;
    /** A group todo's members (`comprised_of`), for a GROUP item's walk (vscimpb127). */
    comprisedOf?: string[];
    /** A GROUP item's selection (vscimpb129): checked by the user and not yet sent by the item — sent whatever its status. */
    forced?: boolean;
    /** A GROUP item's selection: unchecked by the user, or already sent by the item — never sent. */
    excluded?: boolean;
    /**
     * Why the todo may not run now (utils/todoBlockState.ts): an unmet `blocked_by` entry, or a `blocked` status
     * nothing releases. Set by the caller, which reads the blockers; absent: not blocked. The walk holds at it.
     */
    blockedReason?: string;
    /**
     * The quest the todo lives in, when it is not the walk's (a member of a group filed in another quest, read so its
     * status counts for its phase; never walked). Absent: the walk's quest.
     */
    quest?: string;
    /** A group's phases (lists of member refs): the walk goes phase by phase (utils/todoWalkOrder.ts). */
    phases?: string[][];
    /** The todo-based partner quest the todo is placed in: it runs there, never in this walk. */
    partnerQuest?: string;
    /**
     * A reference entry to a group of another quest: the quest its record lives in. A walk over it walks the
     * record's members in that quest (utils/todoWalkOrder.ts), given as sources with the id `<that quest>/<id>`.
     */
    recordQuest?: string;
}

/**
 * A source id `<quest>/<id>` of another quest: a member of a referenced group the walk runs through its own quest
 * (its reads and writes reach the member's own file through the todo manager). Never part of a `<prefix>*` series.
 */
function isQualifiedId(id: string): boolean {
    return id.includes('/');
}

/** A quest todo that matched a `prefix*` pattern, with its parsed number. */
export interface TodoIterationEntry {
    /** Full todo id, e.g. `dsa2-a`. */
    id: string;
    /** The digit run immediately after the prefix, e.g. `2`. */
    index: number;
    /** Todo title/description, when the source carried one. */
    title?: string;
    /** Normalised status — lower-case, dashes, never empty. */
    status: string;
    /** Set when the todo is the user's to do; the walk never dispatches it. */
    userAction?: true;
    /** A manual repeated todo the walk may run although it is `waiting-for-repeat`. */
    walkableRepeat?: true;
    /** Checked in a GROUP item's selection, not yet sent: sent whatever its status (vscimpb129). */
    forced?: true;
    /** Unchecked in a GROUP item's selection, or sent already: never sent. */
    excluded?: true;
    /** Why the todo may not run now; absent: not blocked. */
    blockedReason?: string;
    /**
     * A TODO item over a group todo (status `group`): the group todo itself is sent, as an open todo, and claimed
     * like one (`group` → in-progress; back to `group` when it is not completed). Never set in a prefix or GROUP walk.
     */
    groupAsTodo?: true;
}

/** A group todo's status: sent only by a TODO item over the group todo itself. */
export const GROUP_STATUS = 'group';

/** The one status that makes a todo eligible for dispatch. */
const NOT_STARTED = 'not-started';

/** The status that says "the user has not answered this todo's questions yet". */
const DECISION_NEEDED = 'decision-needed';

/**
 * A todo the walk holds at, waiting for the user: `decision-needed`, or `failed` (its work did not succeed and waits
 * to be replanned, tom_todo_model 7). Both hold a walk the same way.
 */
export function needsAttentionStatus(status: string | undefined): boolean {
    return status === DECISION_NEEDED || status === 'failed';
}

/** A repeated todo done once, waiting for its next repetition. */
const WAITING_FOR_REPEAT = 'waiting-for-repeat';

/**
 * Parse a `prefix*` repeat-count value into its prefix.
 *
 * Returns `undefined` for anything that is not such a pattern — a plain count,
 * a chat-variable name, a non-string, or a bare `*` (an empty prefix would
 * match every todo, which is never what the user meant).
 */
export function parseTodoPrefixPattern(value: unknown): string | undefined {
    if (typeof value !== 'string') {
        return undefined;
    }
    const trimmed = value.trim();
    if (!trimmed.endsWith('*')) {
        return undefined;
    }
    const prefix = trimmed.slice(0, -1);
    return prefix.length > 0 ? prefix : undefined;
}

/**
 * What a walk goes over (vscimpb127): a `<prefix>*` series (a PREFIX item),
 * one todo (`todo:<quest>/<id>`, a TODO item) or a group todo's members in
 * `comprised_of` order (`group:<quest>/<id>`, a GROUP item). All three walk
 * the same way — the per-todo prompt with the todo's record, the claim, the
 * completion check and its continuations, the rules for which todo is sent
 * (open, not blocked, not the user's, not decision-needed).
 */
export type TodoWalk =
    | { kind: 'prefix'; prefix: string }
    | { kind: 'todo' | 'group'; quest: string; id: string };

const TODO_WALK_VALUE = /^(todo|group):([^/\s]+)\/(\S+)$/;

/** The walk a repeat-count value names, or undefined (a count, a chat variable, a malformed value). */
export function parseTodoWalk(value: unknown): TodoWalk | undefined {
    const prefix = parseTodoPrefixPattern(value);
    if (prefix !== undefined) { return { kind: 'prefix', prefix }; }
    if (typeof value !== 'string') { return undefined; }
    const m = TODO_WALK_VALUE.exec(value.trim());
    return m ? { kind: m[1] as 'todo' | 'group', quest: m[2], id: m[3] } : undefined;
}

/** The repeat-count value of a TODO / GROUP item's walk. */
export function todoWalkValue(kind: 'todo' | 'group', quest: string, id: string): string {
    return `${kind}:${quest}/${id}`;
}

/** A walk as messages name it: `"dsa*"`, `todo dsa3`, `group rel1`. */
export function todoWalkLabel(walk: TodoWalk): string {
    return walk.kind === 'prefix' ? `"${walk.prefix}*"` : `${walk.kind} ${walk.id}`;
}

/**
 * The todos a walk goes over, in walk order. A prefix: {@link collectPrefixTodos}.
 * A TODO item: the one todo (number 1). A GROUP item: the group's members of
 * the walk's quest in `comprised_of` order, numbered 1, 2, … (a member of
 * another quest is not walked: the walk runs in the window's quest). A GROUP
 * item over a reference to another quest's group walks the record's members
 * in that quest, each as `<quest>/<id>` (utils/todoWalkOrder.ts).
 */
export function collectWalkTodos(walk: TodoWalk, todos: readonly TodoIterationSource[]): TodoIterationEntry[] {
    if (walk.kind === 'prefix') { return collectPrefixTodos(walk.prefix, todos); }
    const entry = (todo: TodoIterationSource, index: number, phaseWait?: string): TodoIterationEntry => ({
        id: todo.id,
        index,
        title: todo.title,
        status: normaliseStatus(todo.status),
        ...(todo.userAction === true ? { userAction: true as const } : {}),
        ...(todo.walkableRepeat === true ? { walkableRepeat: true as const } : {}),
        ...(todo.forced === true ? { forced: true as const } : {}),
        ...(todo.excluded === true ? { excluded: true as const } : {}),
        // A member of a later phase waits for the earlier phases as a blocked todo waits for its blocker.
        ...(todo.blockedReason || phaseWait ? { blockedReason: todo.blockedReason ?? phaseWait } : {}),
    });
    const own = todos.filter((t) => typeof t?.id === 'string' && (t.quest === undefined || t.quest === walk.quest));
    const byId = new Map(own.map((t) => [t.id, t]));
    if (walk.kind === 'todo') {
        const todo = byId.get(walk.id);
        if (!todo) { return []; }
        const one = entry(todo, 1);
        return [one.status === GROUP_STATUS ? { ...one, groupAsTodo: true as const } : one];
    }
    const group = byId.get(walk.id);
    if (!group) { return []; }
    // The one walk order (utils/todoWalkOrder.ts): phase by phase; members of other quests and partner members are
    // hold members — counted for their phase, never walked here.
    // A source named `<quest>/<id>` is that todo, read through this quest (a member of a referenced group).
    const records = new Map<string, TodoIterationSource>();
    for (const t of todos) { if (typeof t?.id === 'string') { records.set(isQualifiedId(t.id) ? t.id : `${t.quest ?? walk.quest}/${t.id}`, t); } }
    const order = groupWalkOrder(walkRecordOf(group, walk.quest), (quest, id) => {
        const t = records.get(`${quest}/${id}`);
        return t ? walkRecordOf(t, quest) : undefined;
    });
    const out: TodoIterationEntry[] = [];
    for (const m of order.members) {
        if (m.where !== 'walked' || !m.record) { continue; }
        // A walked member of a referenced group lives in the record's quest: its source is `<quest>/<id>`.
        const todo = m.quest === walk.quest ? byId.get(m.id) : records.get(m.ref);
        if (todo) { out.push(entry(todo, out.length + 1, phaseWaitReason(order, m))); }
    }
    return out;
}

/** A walk source as the walk order reads it. */
export function walkRecordOf(t: TodoIterationSource, quest: string): WalkRecord {
    return {
        quest, id: t.id, status: t.status ?? '',
        ...(t.title ? { title: t.title } : {}),
        ...(t.userAction ? { userAction: true } : {}),
        ...(t.walkableRepeat ? { walkableRepeat: true } : {}),
        ...(t.forced ? { forced: true } : {}),
        ...(t.excluded ? { excluded: true } : {}),
        ...(t.blockedReason ? { blockedReason: t.blockedReason } : {}),
        ...(t.comprisedOf ? { comprisedOf: t.comprisedOf } : {}),
        ...(t.phases ? { phases: t.phases } : {}),
        ...(t.partnerQuest ? { partnerQuest: t.partnerQuest } : {}),
        ...(t.recordQuest ? { recordQuest: t.recordQuest } : {}),
    };
}

/**
 * Why a `prefix*` value cannot be iterated, or undefined when it can (or is no
 * prefix pattern at all). A prefix may hold digits (`p2s2ss3-*`), but must not
 * END in one (`001_cleanup*` is a group named with a leading number and fine):
 * the number of a todo is the first digit run after the prefix, so
 * after `p2s2ss3` the id `p2s2ss31` could be todo 1 of `p2s2ss3` or belong to
 * `p2s2ss31`. Such a value is refused where it is set, never queued.
 */
export function todoPrefixPatternError(value: unknown): string | undefined {
    const prefix = parseTodoPrefixPattern(value);
    if (prefix === undefined || !/\d$/.test(prefix)) { return undefined; }
    return `The todo prefix "${prefix}" ends in a digit, so a todo's number cannot be told apart from the prefix `
        + `(after "${prefix}", "${prefix}1" could be todo 1 or another group). End the prefix with a letter, "-" or "_", `
        + `e.g. "${prefix}-*".`;
}

/** Normalise a hand-editable YAML status to the canonical dashed lower-case form. */
function normaliseStatus(status: string | undefined): string {
    const normalised = (status || '').trim().toLowerCase().replace(/_/g, '-');
    return normalised.length > 0 ? normalised : NOT_STARTED;
}

/**
 * Collect the todos that start with `prefix` and hold a number, ordered for
 * iteration.
 *
 * The number is the **first run of digits after the prefix**, wherever it
 * starts: `dsa15b` and `dsa7-review` contribute 15 and 7, and so do todo
 * groups — `xyz-groupa3` and `xyz-groupb1` both belong to `xyz*`, with 3 and
 * 1. The prefix is matched literally, dashes included, so `xyz-groupa*`
 * walks one group only. Ids that don't start with the prefix, or hold no digit
 * after it (`dsable`), are dropped.
 *
 * The order is number ascending, then id alphabetically — so todos sharing a
 * number (`dsa2-a`, `dsa2-b`, or the same number in two groups) are walked in a
 * stable, predictable order rather than in readdir order.
 */
export function collectPrefixTodos(
    prefix: string,
    todos: readonly TodoIterationSource[],
): TodoIterationEntry[] {
    const entries: TodoIterationEntry[] = [];
    for (const todo of todos) {
        const id = todo?.id;
        // A todo of another quest (a hold member read for its phase), and a member a todo-based partner quest runs
        // (02b_rcy7), is never part of a prefix series.
        if (typeof id !== 'string' || !id.startsWith(prefix) || todo.quest !== undefined || todo.partnerQuest !== undefined || isQualifiedId(id)) {
            continue;
        }
        const match = /(\d+)/.exec(id.slice(prefix.length));
        if (!match) {
            continue;
        }
        entries.push({
            id,
            index: parseInt(match[1], 10),
            title: todo.title,
            status: normaliseStatus(todo.status),
            ...(todo.userAction === true ? { userAction: true as const } : {}),
            ...(todo.walkableRepeat === true ? { walkableRepeat: true as const } : {}),
            // A todo the user skipped on a held walk (Continue) is passed (utils/walkBlockView.ts); unchecked in the
            // walk's list it is passed too, checked it is sent whatever its status (utils/groupItemSelection.ts).
            ...(todo.excluded === true ? { excluded: true as const } : {}),
            ...(todo.forced === true ? { forced: true as const } : {}),
            ...(todo.blockedReason ? { blockedReason: todo.blockedReason } : {}),
        });
    }
    entries.sort((a, b) => (a.index - b.index) || a.id.localeCompare(b.id));
    return entries;
}

/**
 * Pick the todo a `prefix*` iteration should dispatch next.
 *
 * Only `not-started` qualifies: `in-progress` means "we already dispatched
 * this one", and completed / cancelled / blocked todos are not work to do.
 * A todo that is the user's to do (`userAction`) is passed: an agent can only
 * prepare it, and since it stays `not-started` the walk would pick it on every
 * pass. It waits for the user while the series goes on
 * ({@link collectUserActionTodos}).
 * Because the dispatcher marks the picked todo `in-progress`, the candidate
 * set strictly shrinks — that is what makes the walk terminate.
 *
 * Returns `undefined` when the value is not a `prefix*` pattern, when nothing
 * matches the prefix, or when every matching todo has already been picked up.
 */
export function pickNextTodoForIteration(
    value: unknown,
    todos: readonly TodoIterationSource[],
): TodoIterationEntry | undefined {
    const walk = parseTodoWalk(value);
    if (walk === undefined) {
        return undefined;
    }
    return collectWalkTodos(walk, todos).find(e => isWalkable(e));
}

/**
 * A todo the walk dispatches: `not-started`, or a manual repeated one it has
 * not run; never the user's own. A GROUP item's selection (vscimpb129) wins:
 * a checked member not yet sent is sent whatever its status, an unchecked or
 * already sent one never.
 */
function isWalkable(e: TodoIterationEntry): boolean {
    if (e.excluded) { return false; }
    if (e.forced) { return true; }
    return walkRuleSends(e) && !e.blockedReason;
}

/**
 * A todo the walk holds at because it is blocked: its blockers are not done
 * (`blockedReason`, read by the caller), and it is otherwise the walk's to run
 * — open (not-started, or still marked `blocked`), not the user's, not taken
 * out of a GROUP item's selection. A checked member is sent whatever blocks it.
 */
function isBlockedStop(e: TodoIterationEntry): boolean {
    if (e.excluded || e.forced || !e.blockedReason || e.userAction) { return false; }
    return e.status === NOT_STARTED || e.status === 'blocked' || (e.status === GROUP_STATUS && e.groupAsTodo === true);
}

/** What the walk's usual rules send: `not-started` (or a manual repeated todo it has not run), not the user's own. */
export function walkRuleSends(e: { status?: string; userAction?: boolean; walkableRepeat?: boolean; groupAsTodo?: boolean }): boolean {
    const status = normaliseStatus(e.status);
    return (status === NOT_STARTED || (status === WAITING_FOR_REPEAT && e.walkableRepeat === true) || (status === GROUP_STATUS && e.groupAsTodo === true)) && !e.userAction;
}

/**
 * The ids a walk has run: the todos its repetition answers name, the todos it
 * claimed (`walkedTodos`), and the one it walked last. A manual repeated todo among them is not run again by the
 * same walk (it goes back to `waiting-for-repeat` when done, so its status
 * alone would not end the walk).
 */
export function walkableRepeatIds(item: { repeatTodoId?: string; repetitionAnswers?: ReadonlyArray<{ key: string }>; walkedTodos?: readonly string[] }): Set<string> {
    const ran = new Set<string>([...(item.repetitionAnswers ?? []).map((a) => a.key), ...(item.walkedTodos ?? [])]);
    if (item.repeatTodoId) { ran.add(item.repeatTodoId); }
    return ran;
}

/** How the error of a queue item whose `prefix*` walk has nothing to walk over begins. */
export const EMPTY_TODO_ITERATION_ERROR = 'Nothing to iterate over';

/** Is this item error the one {@link emptyTodoIterationReason} wrote? */
export function isEmptyTodoIterationError(error: unknown): boolean {
    return typeof error === 'string' && error.startsWith(EMPTY_TODO_ITERATION_ERROR);
}

/**
 * Why a `prefix*` walk would go over nothing, or `undefined` when it has
 * something to do (or `value` is no prefix pattern). Something to do is a
 * todo of the series that is `not-started` and not the user's, `blocked` (it
 * may be released while the walk runs) or `decision-needed` (the walk holds
 * there for the user). Everything else — completed, cancelled, in-progress,
 * the user's own — the walk passes, so a series of only those, or no series
 * at all, would end the item without a single send. (The queue's view of the
 * todos, utils/walkBlockView.ts, gives a stale in-progress todo — one no
 * running item works on — as not-started: the walk runs it.)
 */
export function emptyTodoIterationReason(
    value: unknown,
    todos: readonly TodoIterationSource[],
    questId: string | undefined,
): string | undefined {
    const walk = parseTodoWalk(value);
    if (walk === undefined) { return undefined; }
    const label = todoWalkLabel(walk);
    if (!questId) {
        return `${EMPTY_TODO_ITERATION_ERROR}: ${label} walks the todos of the window's quest, and no quest is active.`;
    }
    if (walk.kind !== 'prefix' && walk.quest !== questId) {
        return `${EMPTY_TODO_ITERATION_ERROR}: ${label} is a todo of quest "${walk.quest}", and this window works on "${questId}".`;
    }
    const series = collectWalkTodos(walk, todos).filter((e) => !e.excluded);
    if (series.length === 0 && collectWalkTodos(walk, todos).length > 0) {
        return `${EMPTY_TODO_ITERATION_ERROR}: every member of ${label} is unchecked in the item's selection or sent already.`;
    }
    if (series.length === 0) {
        if (walk.kind === 'todo') { return `${EMPTY_TODO_ITERATION_ERROR}: quest "${questId}" has no todo "${walk.id}".`; }
        if (walk.kind === 'group') {
            const group = todos.find((t) => t.id === walk.id && (t.quest === undefined || t.quest === questId));
            if (!group) { return `${EMPTY_TODO_ITERATION_ERROR}: quest "${questId}" has no todo "${walk.id}".`; }
            return group.recordQuest
                ? `${EMPTY_TODO_ITERATION_ERROR}: the group "${walk.id}" (a reference to ${group.recordQuest}/${walk.id}) has no member in quest "${questId}" or "${group.recordQuest}" this walk runs; members in other quests and members placed in partner quests run there.`
                : `${EMPTY_TODO_ITERATION_ERROR}: the group "${walk.id}" has no member in quest "${questId}".`;
        }
        const prefix = walk.kind === 'prefix' ? walk.prefix : '';
        return `${EMPTY_TODO_ITERATION_ERROR}: no todo of quest "${questId}" has an id starting with "${prefix}" followed by a number.`;
    }
    // A prefix series of nothing but groups (own groups, references to other quests' groups): a walk never opens a
    // group, so it would send nothing. Each group is run as a GROUP item.
    if (walk.kind === 'prefix' && series.every((e) => e.status === GROUP_STATUS)) {
        const ids = series.map((e) => `\`${e.id}\``).join(', ');
        const items = series.map((e) => `\`group:${questId}/${e.id}\``).join(', ');
        return series.length === 1
            ? `${EMPTY_TODO_ITERATION_ERROR}: ${label} in quest "${questId}" found only the group ${ids} (a group, run as a GROUP item): queue ${items} instead.`
            : `${EMPTY_TODO_ITERATION_ERROR}: ${label} in quest "${questId}" found only the groups ${ids} (groups, each run as a GROUP item): queue ${items} instead.`;
    }
    // A todo whose blocker is not done counts too: the walk holds at it and runs it once it is released.
    const workable = series.some((e) => isWalkable(e) || isBlockedStop(e) || e.status === 'blocked' || needsAttentionStatus(e.status));
    if (workable) { return undefined; }
    const counts = new Map<string, number>();
    for (const e of series) {
        const key = e.status === NOT_STARTED && e.userAction ? 'yours (user_action)' : e.status;
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const summary = [...counts].map(([status, n]) => `${n} ${status}`).join(', ');
    const noun = series.length === 1 ? 'todo' : 'todos';
    return `${EMPTY_TODO_ITERATION_ERROR}: none of the ${series.length} ${noun} of ${label} in quest "${questId}" is open (${summary}). `
        + 'Add or reopen a todo, then set the item to staged or pending.';
}

/**
 * The `not-started` todos of a `prefix*` series that are the user's to do —
 * the ones the walk passes. In series order.
 */
export function collectUserActionTodos(
    value: unknown,
    todos: readonly TodoIterationSource[],
): TodoIterationEntry[] {
    const walk = parseTodoWalk(value);
    if (walk === undefined) {
        return [];
    }
    return collectWalkTodos(walk, todos).filter(e => e.status === NOT_STARTED && e.userAction && !e.excluded && !e.forced);
}

/**
 * The todos of a `prefix*` series that are still waiting on the user.
 *
 * Returned in series order so the manager can name them in the order the user
 * will find them in the todo file.
 */
export function collectDecisionNeededTodos(
    value: unknown,
    todos: readonly TodoIterationSource[],
): TodoIterationEntry[] {
    const walk = parseTodoWalk(value);
    if (walk === undefined) {
        return [];
    }
    return collectWalkTodos(walk, todos).filter(e => needsAttentionStatus(e.status));
}

/**
 * The `decision-needed` todo that holds a `prefix*` walk, as a one-element
 * list, or `[]` when the walk is not held. The walk is held only when the
 * todo it would take next is waiting on the user: in series order, the first
 * todo the walk would run or stop at — walkable, or `decision-needed` — is
 * a `decision-needed` one. A decision further down the series holds nothing
 * yet: the todos before it run, and the walk holds when it reaches it.
 */
export function decisionHoldingWalk(
    value: unknown,
    todos: readonly TodoIterationSource[],
): TodoIterationEntry[] {
    const walk = parseTodoWalk(value);
    if (walk === undefined) {
        return [];
    }
    const next = collectWalkTodos(walk, todos).find(e => (needsAttentionStatus(e.status) && !e.excluded && !e.forced) || isBlockedStop(e) || isWalkable(e));
    return next && needsAttentionStatus(next.status) ? [next] : [];
}

/**
 * The blocked todo that holds a walk, as a one-element list, or `[]`: the
 * todo the walk would take next (series order) is blocked — a blocker of it
 * is not completed. Like an unmade decision it holds the walk only when the
 * walk reaches it: the todos before it run.
 */
export function blockHoldingWalk(
    value: unknown,
    todos: readonly TodoIterationSource[],
): TodoIterationEntry[] {
    const walk = parseTodoWalk(value);
    if (walk === undefined) {
        return [];
    }
    const next = collectWalkTodos(walk, todos).find(e => (needsAttentionStatus(e.status) && !e.excluded && !e.forced) || isBlockedStop(e) || isWalkable(e));
    return next && !needsAttentionStatus(next.status) && isBlockedStop(next) ? [next] : [];
}

/** A todo as the unblock check needs it: its id, status and machine-readable block conditions. */
export interface BlockableTodo extends TodoIterationSource {
    /** Ids of the todos this one waits for (`<quest>/<id>` for another quest). */
    blockedBy?: string[];
    /** Release conditions (`"pkg >= x.y.z"` on pub.dev), judged by the caller's {@link UntilVerdict}. */
    blockedUntil?: string[];
}

/** The verdict of one `blocked_until` condition from the versions known now (todoBlockingCascade.ts `blockedUntilVerdict`). */
export type UntilVerdict = (condition: string) => 'met' | 'open' | 'unknown';

/** The status of a blocker, or `undefined` when no todo with that id exists any more. */
export type BlockerLookup = (ref: string) => { status?: string } | undefined;

/**
 * A blocker counts as done when it is completed or cancelled, found live or in
 * an archived / deleted file; one that exists nowhere does not (an unknown id),
 * as `_bin/check_todo_blocks.py` and the cascade (todoBlockingCascade.ts) read it.
 */
function blockerIsDone(found: { status?: string } | undefined): boolean {
    if (!found) { return false; }
    const status = normaliseStatus(found.status);
    return status === 'completed' || status === 'cancelled';
}

/**
 * The `blocked` todos of a `prefix*` series that may run now: every todo
 * named in `blocked_by` is done — completed or cancelled, live or archived /
 * deleted. Usually the cascade has released them already when their blocker
 * completed (todoBlockingCascade.ts); this sweep catches what it missed (a
 * todo edited outside the extension). The runner sets them back to
 * `not-started` before picking, so a todo that waited on an earlier one of
 * the same list runs as soon as that one is done.
 *
 * A `blocked_until` condition (`<package> >= <x.y.z>`) counts as met when
 * `untilVerdict` says so, from the versions the version check knows
 * (verblock1); one whose version is not known holds, and so does every
 * condition when no `untilVerdict` is given. A todo stays blocked when one
 * blocker or condition is still open, or when it names neither (a block
 * stated only in prose cannot be checked).
 */
export function todosToUnblock(
    value: unknown,
    todos: readonly BlockableTodo[],
    lookup: BlockerLookup,
    untilVerdict?: UntilVerdict,
): Array<{ id: string; blockers: string[]; conditions?: string[] }> {
    const walk = parseTodoWalk(value);
    if (walk === undefined) { return []; }
    const series = new Set(collectWalkTodos(walk, todos).filter((e) => e.status === 'blocked').map((e) => e.id));
    const out: Array<{ id: string; blockers: string[]; conditions?: string[] }> = [];
    for (const todo of todos) {
        if (!series.has(todo.id)) { continue; }
        const blockers = todo.blockedBy ?? [];
        const conditions = (todo.blockedUntil ?? []).filter((c) => typeof c === 'string' && c.trim() !== '');
        if (blockers.length === 0 && conditions.length === 0) { continue; }
        if (conditions.length && (!untilVerdict || !conditions.every((c) => untilVerdict(c) === 'met'))) { continue; }
        if (blockers.every((ref) => blockerIsDone(lookup(ref)))) {
            out.push({ id: todo.id, blockers: [...blockers], ...(conditions.length ? { conditions } : {}) });
        }
    }
    return out;
}

/** Reads and writes the quest todos for {@link releaseUnblockedTodos}. */
export interface TodoUnblockPort {
    /** The live todos of a quest (archived and deleted siblings excluded). */
    readTodos(questId: string): BlockableTodo[];
    /** Write a status; `false` when the write did not stick. */
    writeStatus(questId: string, todoId: string, status: string): boolean;
    /** The status of a todo of the quest in its archived / deleted files; undefined when it is in none. */
    archivedStatus?(questId: string, todoId: string): string | undefined;
    /** The verdict of a `blocked_until` condition from the versions known now; without it a condition holds. */
    untilVerdict?: UntilVerdict;
}

/**
 * Before a `prefix*` walk picks its next todo: set every blocked todo of the
 * series whose blockers are all done back to `not-started`
 * ({@link todosToUnblock}). A blocker `<quest>/<id>` is looked up in that
 * quest; any other id in the iteration's own quest.
 */
export function releaseUnblockedTodos(
    value: unknown,
    questId: string,
    port: TodoUnblockPort,
): { released: Array<{ id: string; blockers: string[]; conditions?: string[] }>; failed: string[] } {
    const own = port.readTodos(questId);
    const byQuest = new Map<string, Map<string, BlockableTodo>>([[questId, new Map(own.map((t) => [t.id, t]))]]);
    const lookup: BlockerLookup = (ref) => {
        const slash = ref.indexOf('/');
        const quest = slash > 0 ? ref.slice(0, slash) : questId;
        const id = slash > 0 ? ref.slice(slash + 1) : ref;
        let todos = byQuest.get(quest);
        if (!todos) {
            todos = new Map(port.readTodos(quest).map((t) => [t.id, t]));
            byQuest.set(quest, todos);
        }
        const live = todos.get(id);
        if (live) { return live; }
        const archived = port.archivedStatus?.(quest, id);
        return archived === undefined ? undefined : { status: archived };
    };
    const released: Array<{ id: string; blockers: string[]; conditions?: string[] }> = [];
    const failed: string[] = [];
    for (const u of todosToUnblock(value, own, lookup, port.untilVerdict?.bind(port))) {
        if (port.writeStatus(questId, u.id, 'not-started')) { released.push(u); } else { failed.push(u.id); }
    }
    return { released, failed };
}

/** What the main stage should send next — see {@link planMainStageDispatch}. */
export type MainStageDispatchPlan =
    | { mode: 'counter'; repeatIndex: number }
    | { mode: 'todo'; todo: TodoIterationEntry; waitingForUser?: TodoIterationEntry[] }
    | { mode: 'decision-needed'; todos: TodoIterationEntry[] }
    | { mode: 'todo-blocked'; todos: TodoIterationEntry[] }
    | { mode: 'exhausted'; waitingForUser?: TodoIterationEntry[] };

/**
 * Decide whether the main stage has another prompt to send, and what drives it.
 *
 * **Counter mode** (numeric or variable repeat count) sends while
 * `sentCount < repeatCount`, and reports the 0-based index of the repetition
 * about to go out.
 *
 * **Todo-iteration mode** (a `prefix*` repeat count) ignores `sentCount`
 * entirely: the loop runs while a `not-started` todo matching the prefix is
 * left. `repeatCount` stays meaningful only as the *displayed* series size.
 * Because the dispatcher marks the picked todo `in-progress`, the candidate
 * set strictly shrinks — the walk cannot loop forever.
 *
 * A prefix that matches no todo at all is `exhausted`, not a single run: a
 * "work on ${repeatTodoId}" prompt with no todo to name is worse than no
 * prompt. The caller logs that case.
 *
 * **An unmade decision holds the walk when it is next.** When the todo the
 * walk would take next (series order, lowest number first) is
 * `decision-needed`, the plan reports `decision-needed` with that todo, ahead
 * of both the pick and the exhausted check ({@link decisionHoldingWalk}): the
 * todo is never run, and reporting `exhausted` would quietly finish the queue
 * item with the question never surfacing. A `decision-needed` todo further
 * down the series does not hold the todos before it — they run, and the walk
 * holds when it reaches the open decision.
 *
 * **A blocked todo holds the walk when it is next**, the same way: the plan
 * reports `todo-blocked` with it ({@link blockHoldingWalk}; the caller has
 * released the todos whose blockers are done before it asks). A todo blocked
 * further down holds nothing yet.
 *
 * **User-action todos are passed**, not held on: the walk takes the next todo
 * and the plan names the passed ones in `waitingForUser` (present only when
 * there are some), so the caller can say they are left for the user.
 */
export function planMainStageDispatch(
    repeatCountRaw: number | string | undefined,
    sentCount: number,
    repeatCount: number,
    todos: readonly TodoIterationSource[],
): MainStageDispatchPlan {
    if (parseTodoWalk(repeatCountRaw) !== undefined) {
        const waiting = decisionHoldingWalk(repeatCountRaw, todos);
        if (waiting.length > 0) {
            return { mode: 'decision-needed', todos: waiting };
        }
        const blocked = blockHoldingWalk(repeatCountRaw, todos);
        if (blocked.length > 0) {
            return { mode: 'todo-blocked', todos: blocked };
        }
        const todo = pickNextTodoForIteration(repeatCountRaw, todos);
        const forUser = collectUserActionTodos(repeatCountRaw, todos);
        const passed = forUser.length > 0 ? { waitingForUser: forUser } : {};
        return todo ? { mode: 'todo', todo, ...passed } : { mode: 'exhausted', ...passed };
    }
    return sentCount < repeatCount ? { mode: 'counter', repeatIndex: sentCount } : { mode: 'exhausted' };
}

/** The part of `LastDispatchedInfo` that decides what a resend puts on the wire. */
export interface ResendSnapshot {
    kind: 'prePrompt' | 'main' | 'followUp' | 'walkStage';
    /** The expanded text `dispatchStage` was called with last time. */
    expandedText: string;
}

/**
 * Decide which text a Resend should dispatch: the recorded snapshot, or the
 * item's current prompt.
 *
 * The snapshot is the right answer for a *retry* — a dispatch lost to a
 * transport error should go out byte-identical. But the queue also invites a
 * different move: cancel a running item, correct the prompt, send it again.
 * That path reverts the item to `staged` and rebuilds `expandedText` from the
 * corrected `originalText`, and replaying the snapshot there sends the text the
 * user just cancelled — the edit visible in the item and absent from the wire.
 *
 * So for the **main** stage the current text wins: an edit is an explicit
 * statement of what should now be sent, and when nothing was edited the two
 * values are equal anyway, leaving the retry byte-identical.
 *
 * The other two stages keep the snapshot. `expandedText` is a scratch field the
 * pre-prompt and follow-up builders overwrite in place, so it holds whichever
 * stage ran last — never a substitute for the stage being replayed.
 *
 * `undefined` (the field is optional on the persisted shape) falls back to the
 * snapshot so a resend cannot dispatch nothing. An empty *string* is a real
 * edit and is sent as one.
 */
export function resolveResendText(
    snapshot: ResendSnapshot,
    currentExpandedText: string | undefined,
): string {
    if (snapshot.kind !== 'main' || currentExpandedText === undefined) {
        return snapshot.expandedText;
    }
    return currentExpandedText;
}

/**
 * Resolve a `prefix*` repeat-count against a set of quest-todo ids.
 *
 * The count is the **highest number** among the matching todos — see
 * {@link collectPrefixTodos} for the matching rule. It is the size of the
 * series, not the work left: status is deliberately ignored, so the displayed
 * total stays put while the iteration walks past already-completed todos.
 *
 * Returns `undefined` when `value` is not a `prefix*` pattern (so the caller
 * falls through to normal repeat-count resolution). When the pattern matches
 * but no numbered todo is found, returns `1` — a single run, never zero.
 *
 * Pure / context-free so it can be unit tested without the vscode-coupled
 * PromptQueueManager (mirrors the `computeRemovalEffect` pattern). Resolution
 * against the live quest todos must happen at **processing** time, not enqueue
 * time, so the manager reads the todo ids fresh and calls this helper from the
 * processing chokepoint.
 */
export function resolveTodoPrefixRepeatCount(
    value: number | string | undefined,
    todos: ReadonlyArray<string | TodoIterationSource>,
): number | undefined {
    const walk = parseTodoWalk(value);
    if (walk === undefined) {
        return undefined;
    }
    // A TODO item is one todo; a GROUP item its members (their count); a prefix its highest number.
    const entries = collectWalkTodos(walk, todos.map((t) => (typeof t === 'string' ? { id: t } : t)));
    const highest = entries.length > 0 ? entries[entries.length - 1].index : 0;
    return Math.max(1, highest);
}

/** Outcome of removing one queue item — see {@link computeRemovalEffect}. */
export interface QueueRemovalEffect<T> {
    /** The items array with the target id filtered out. */
    items: T[];
    /** The removed item, or `undefined` when the id matched nothing. */
    removed: T | undefined;
    /** True when the removed item was the one currently `sending`. */
    wasSending: boolean;
    /**
     * Auto-send state the caller should adopt after the removal. Deleting the
     * `sending` item forces it OFF so the queue does not immediately dispatch
     * the next pending item after the user interrupted the running one;
     * otherwise the incoming value is preserved.
     */
    nextAutoSendEnabled: boolean;
}

/**
 * Pure decision for removing a queue item.
 *
 * Deleting the item that is currently `sending` must interrupt execution:
 * the caller has to abort the in-flight dispatch (signalled by `wasSending`)
 * and drop auto-send to OFF (`nextAutoSendEnabled`). Without this, the handler
 * keeps executing a prompt that no longer exists in the queue and the stop
 * button can't reach it (the sending item is gone), while auto-send would fire
 * the next pending prompt as if nothing happened.
 *
 * Kept pure/context-free so it can be unit tested without the vscode-coupled
 * PromptQueueManager (mirrors the `applyCrashRecovery` / `convertStagedToPending`
 * pattern).
 */
export function computeRemovalEffect<T extends { id: string; status: string }>(
    items: readonly T[],
    id: string,
    autoSendEnabled: boolean,
): QueueRemovalEffect<T> {
    const removed = items.find(i => i.id === id);
    const wasSending = removed?.status === 'sending';
    return {
        items: items.filter(i => i.id !== id),
        removed,
        wasSending,
        nextAutoSendEnabled: wasSending ? false : autoSendEnabled,
    };
}

/** The part of a queue item that decides whether its decision block is over. */
export interface DecisionHeldItem {
    status: string;
    /** The raw repeat count — a `prefix*` pattern names the series to check. */
    repeatCount?: number | string;
}

/**
 * Put back to `pending` every `decision-needed` item whose walk is no longer
 * held at an unanswered todo, and return the ones that moved (so the caller can name
 * them in the log).
 *
 * **Why the condition matters.** Releasing every held item unconditionally
 * reads as harmless — the dispatch gate would simply block it again. It is not:
 * the released item is typically the *first* `pending` item in array order, so
 * `sendNext` picks it, the gate re-blocks it and switches auto-send back OFF.
 * The queue never reaches the prompts that have nothing to decide, and pressing
 * play looks like it does nothing. Releasing only what is genuinely resolved
 * leaves the blocked item held and lets the rest of the queue drain.
 *
 * An item is released when {@link decisionHoldingWalk} finds no todo holding
 * its walk — the todo it was held at has left `decision-needed` (answering its decisions alone
 * does not do it; a later
 * `decision-needed` todo of the series holds it again only when the walk
 * reaches it) — which also covers the cases where nothing *can* resolve it: a repeat
 * count that is not a `prefix*` pattern, or a todo set that came back empty.
 * Both are recoverable (the gate reports `exhausted` and the item finishes);
 * holding such an item forever is not.
 *
 * Only `status` is touched, so an item that had already dispatched repetitions
 * resumes on its counters instead of re-sending from the top.
 *
 * Pure/context-free so it can be unit tested without the vscode-coupled
 * PromptQueueManager (mirrors the `convertStagedToPending` pattern).
 */
export function releaseResolvedDecisionItems<T extends DecisionHeldItem>(
    items: readonly T[],
    todos: readonly TodoIterationSource[] | ((item: T) => readonly TodoIterationSource[]),
): T[] {
    const released: T[] = [];
    for (const item of items) {
        if (item.status !== DECISION_NEEDED) {
            continue;
        }
        // Per item when a function: a GROUP item's selection changes what holds it (vscimpb129).
        if (decisionHoldingWalk(item.repeatCount, typeof todos === 'function' ? todos(item) : todos).length > 0) {
            continue;
        }
        item.status = 'pending';
        released.push(item);
    }
    return released;
}

export function convertStagedToPending(items: Array<{ status: string }>): number {
    let changed = 0;
    for (const item of items) {
        if (item.status === 'staged') {
            item.status = 'pending';
            changed += 1;
        }
    }
    return changed;
}

function fillRepetitionPlaceholders(template: string, repeatCount: number, repeatIndex: number): string {
    // Placeholder expansion is handled by the standard resolver in PromptQueueManager.
    // Keep this utility pure and context-free for deterministic unit tests.
    return template;
}

/**
 * Subset of a sending queue item the next-template-iteration builder
 * needs to read. Mirrors `QueuedPrompt` from `promptQueueManager.ts` for
 * the fields that survive across template iterations; kept local so the
 * pure helper has no dependency on the manager type.
 */
/**
 * What every template iteration of an item shares besides its prompts: where
 * it runs (transport, profile, session) and what it reports when the last
 * iteration is done (the done-notification, the sender, a temporary session).
 */
export interface TemplateIterationCarried {
    transport?: 'anthropic';
    anthropicProfileId?: string;
    anthropicConfigId?: string;
    session?: string;
    doneNotificationPrompt?: string;
    doneNotificationDisabled?: boolean;
    from?: { quest: string; windowId: string; host: string; sentAt: string };
    temporarySession?: boolean;
}

export interface NextTemplateIterationSource extends TemplateIterationCarried {
    originalText: string;
    template?: string;
    type?: string;
    repeatCount?: number | string;
    repeatPrefix?: string;
    repeatSuffix?: string;
    templateRepeatCount?: number | string;
    templateRepeatIndex?: number;
    prePrompts?: Array<{
        text: string;
        template?: string;
        repeatCount?: number | string;
    }>;
    followUps?: Array<{
        originalText: string;
        template?: string;
        repeatCount?: number | string;
    }>;
}

/**
 * Parameters for `PromptQueueManager.enqueue()` plus a `progressLabel`
 * the caller uses when logging. Returned by `buildNextTemplateIterationParams`
 * when another template iteration is required.
 */
export interface NextTemplateIterationParams extends TemplateIterationCarried {
    originalText: string;
    template?: string;
    type?: string;
    repeatCount?: number | string;
    repeatIndex: 0;
    repeatPrefix?: string;
    repeatSuffix?: string;
    templateRepeatCount?: number | string;
    templateRepeatIndex: number;
    prePrompts: Array<{
        text: string;
        template?: string;
        repeatCount?: number | string;
    }>;
    followUps: Array<{
        originalText: string;
        template?: string;
        repeatCount?: number | string;
    }>;
    initialStatus: 'pending';
    deferSend: true;
    /** Decision metadata — for logging. Not consumed by `enqueue()`. */
    progressLabel: string;
}

/**
 * Build the params to enqueue the next iteration of a template-repeat
 * sequence, or `null` when the sequence has reached its target count.
 *
 * Pure / unit-testable: every completion path of `PromptQueueManager`
 * (a finished dispatch, a resumed one, a resend, manual continue) shares it.
 */
/** The carried fields that are set on `item`. */
export function templateIterationCarried(item: TemplateIterationCarried): TemplateIterationCarried {
    const out: TemplateIterationCarried = {};
    if (item.transport) { out.transport = item.transport; }
    if (item.anthropicProfileId) { out.anthropicProfileId = item.anthropicProfileId; }
    if (item.anthropicConfigId) { out.anthropicConfigId = item.anthropicConfigId; }
    if (item.session) { out.session = item.session; }
    if (item.doneNotificationPrompt) { out.doneNotificationPrompt = item.doneNotificationPrompt; }
    if (item.doneNotificationDisabled) { out.doneNotificationDisabled = true; }
    if (item.from) { out.from = item.from; }
    if (item.temporarySession) { out.temporarySession = true; }
    return out;
}

export function buildNextTemplateIterationParams(
    sending: NextTemplateIterationSource,
    resolvedTemplateRepeatCount: number,
): NextTemplateIterationParams | null {
    const decision = computeRepeatDecision({
        repeatCount: sending.templateRepeatCount,
        repeatIndex: sending.templateRepeatIndex,
    }, resolvedTemplateRepeatCount);

    if (!decision.shouldRepeat) {
        return null;
    }

    return {
        ...templateIterationCarried(sending),
        originalText: sending.originalText,
        template: sending.template,
        type: sending.type,
        repeatCount: sending.repeatCount,
        repeatIndex: 0,
        repeatPrefix: sending.repeatPrefix,
        repeatSuffix: sending.repeatSuffix,
        templateRepeatCount: sending.templateRepeatCount,
        templateRepeatIndex: decision.nextRepeatIndex,
        prePrompts: (sending.prePrompts || []).map(pp => ({
            text: pp.text,
            template: pp.template,
            repeatCount: pp.repeatCount,
        })),
        followUps: (sending.followUps || []).map(f => ({
            originalText: f.originalText,
            template: f.template,
            repeatCount: f.repeatCount,
        })),
        initialStatus: 'pending',
        deferSend: true,
        progressLabel: decision.progressLabel,
    };
}

export function applyRepetitionAffixes(input: RepetitionAffixInput): string {
    const rawCount = typeof input.repeatCount === 'string' ? parseInt(input.repeatCount, 10) || 0 : (input.repeatCount || 0);
    const repeatCount = Math.max(0, Math.round(rawCount));
    const repeatIndex = Math.max(0, Math.round(input.repeatIndex || 0));
    const prefix = (input.repeatPrefix || '').trim();
    const suffix = (input.repeatSuffix || '').trim();

    const segments: string[] = [];
    if (prefix.length > 0) {
        segments.push(fillRepetitionPlaceholders(prefix, repeatCount, repeatIndex));
    }

    segments.push(input.originalText);

    if (suffix.length > 0) {
        segments.push(fillRepetitionPlaceholders(suffix, repeatCount, repeatIndex));
    }

    return segments.join('\n\n');
}

/** Queue-level transport defaults, as surfaced by the dropdowns above the queue. */
export interface QueueTransportDefaults {
    transport: 'anthropic';
    anthropicProfileId?: string;
    anthropicConfigId?: string;
}

/** Minimal shape of a queued item's transport/profile override fields. */
export interface QueueTransportTarget {
    transport?: 'anthropic';
    anthropicProfileId?: string;
    anthropicConfigId?: string;
}

/**
 * Copy the queue-level default transport + Anthropic profile (and its derived
 * config) onto a single item, mutating and returning it.
 *
 * This is the "adopt queue settings" action wired to the per-item header
 * button. Unlike the staged-only per-item override (`updateItemTransport`),
 * it is meant to run for an item in ANY status — including a currently
 * sending/repeating item — so the caller applies it without an
 * editable-status guard. Only the transport and Anthropic profile/config are
 * touched; status, repetition counters, template and text are deliberately
 * left intact, so a repeating item keeps its place and its next repetition's
 * transport resolution reads the freshly-adopted values.
 *
 * Empty/whitespace profile and config ids collapse to `undefined` so the item
 * mirrors the queue default exactly (no stale override left behind).
 */
export function applyQueueDefaultTransportToItem<T extends QueueTransportTarget>(
    item: T,
    defaults: QueueTransportDefaults,
): T {
    item.transport = defaults.transport;
    item.anthropicProfileId = defaults.anthropicProfileId?.trim() ? defaults.anthropicProfileId : undefined;
    item.anthropicConfigId = defaults.anthropicConfigId?.trim() ? defaults.anthropicConfigId : undefined;
    return item;
}
