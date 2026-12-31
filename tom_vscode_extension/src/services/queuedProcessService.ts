/**
 * The process item's service (collab_execution part queued-processes, 04_cex4): it applies the queued-process
 * runner (utils/queuedProcessRunner.ts) to a process item (utils/processItem.ts) and the todo the item belongs to.
 *
 * - **Start** ({@link QueuedProcessService.start}): checks the process's category and input against the todo again,
 *   holds the item `run-busy` while another process item of its lane runs or another live item drives the todo's
 *   process, then starts the process on the todo (its `processes` entry at the first position, `queuedBy: <item>`)
 *   or continues the entry already there (taking over a stale `queuedBy`).
 * - **The next action** ({@link QueuedProcessService.next}): the runner's, from the todo's entry as it is now, the
 *   item's progress, its open children, the todo's holds, the loop's walk order re-read and the judge's state.
 * - **A move** ({@link QueuedProcessService.applyMove}): written into the todo's entry (re-read first), with the
 *   item's progress (levels started and ended, a loop's member started or finished).
 * - **The end** ({@link QueuedProcessService.finish}): the entry keeps its completed position and loses its
 *   `queuedBy`. **Abort** ({@link QueuedProcessService.abort}): the entry goes back to where the item found it — gone
 *   when the item created it, its earlier position otherwise.
 * - **Decisions** the user (or the judge, through tomAi_setProcessState) takes at a gate, a decision or a user
 *   step ({@link QueuedProcessService.decisionOptions}, {@link QueuedProcessService.decide}).
 * - **Stale marks** ({@link QueuedProcessService.clearStale}): a `queuedBy` naming no live item is cleared.
 *
 * Everything outside comes through {@link QueuedProcessPorts}; the queue manager wires them
 * (managers/promptQueueManager.ts).
 */

import { planWrapper, pseudoVariables, wrapperEnd, type WrapperRecord } from '../utils/pseudoWrappers';
import {
    EMPTY_PROCESS_STATE, applyProcessChange, availableMoves, inputKindOf, decisionAt, decisionStepAt, findPhase, findStep, passExcluded, selectProcess, userActionAt,
    type ConditionOptions, type ProcessChange, type ProcessDecidedBy, type ProcessDefinition, type ProcessLoop, type ProcessState,
} from '../utils/processDefinition';
import { decisionDialog, positionText, userActionConfirmation } from '../utils/processActionPrompt';
import { nextRunnerAction, positionKey, type RunnerAction, type RunnerChild } from '../utils/queuedProcessRunner';
import { loopFinished, nextLoopMember, openMembers, type LoopProgress } from '../utils/processLoop';
import { endNestedLevel, pushNestedLevel } from '../utils/processStack';
import { passPhasesUpTo, type GroupWalkOrder, type WalkMember } from '../utils/todoWalkOrder';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';
import { guidelineProcessTypeOf, processTypeLevel } from '../utils/aspectChainLevels';
import type { AspectChoiceValue } from '../utils/aspectGuidelines';
import type { GuidelineProcessType } from '../utils/processSettings';
import {
    entryOf, entryStack, entryWith, openChildren, failedChildren, processItemRefusal, processTodoOf, runBusyBy, withEntry, withoutEntry,
    type EntryMove, type ProcessChild, type ProcessHold, type ProcessItemTodo, type ProcessMover, type ProcessProgress, type QueuedProcess,
} from '../utils/processItem';

/** The process-type level and the chain of a process prompt (07_cex5, {@link QueuedProcessService.guidelineContext}). */
export interface ProcessGuidelineContext {
    processType: GuidelineProcessType;
    guidelines?: Record<string, AspectChoiceValue>;
    /** The group and the todo the running level works on, `<quest>/<id>`. */
    groupRef?: string;
    todoRef?: string;
}

/** What a deputy reads at a decision (07_cex4, utils/processDeputy.ts). */
export interface DeputyContext {
    position: string;
    process: string;
    todo: string;
    spec: ProcessDecidedBy | undefined;
    choices: string[];
    lastAnswer?: string;
    iteration?: number;
    cap?: number;
    suggestions?: Array<{ process: string; reason?: string; followUp?: string }>;
}

/** A todo as the service reads it (a pointer resolved to its record). */
export interface ProcessTodoRecord extends ProcessItemTodo {
    /** Where the record lives. */
    quest: string;
    entries: TodoProcessEntry[];
    /** A review todo: its prompts run in the reviewer's fresh session. */
    review?: boolean;
    /** The todo's own `review` setting as written (`review`, `no_review`, `default`): a wrapper takes it over (08_cex14). */
    reviewFlag?: string;
    /** Why it may not run now (an unmet blocker); absent: not blocked. */
    blockedReason?: string;
    title?: string;
    /** A group's members. */
    comprisedOf?: string[];
    /** A wrapper a process item filed (04_cex6). */
    generated?: boolean;
}

export interface QueuedProcessPorts {
    definition(id: string): ProcessDefinition | undefined;
    definitions(): ReadonlyMap<string, ProcessDefinition>;
    readTodo(quest: string, id: string): ProcessTodoRecord | undefined;
    writeEntries(quest: string, id: string, entries: TodoProcessEntry[]): void;
    /** The walk order of the todo `ref` (`<quest>/<id>`) a loop runs over, re-read now. */
    walkOrder(ref: string): GroupWalkOrder | undefined;
    /** Whether a group member has no open member of its own. */
    isEmptyGroup?(member: WalkMember): boolean;
    /** Every todo of `quest` with a `processes` entry (for the stale marks). */
    todosWithEntries?(quest: string): Array<{ id: string; entries: TodoProcessEntry[] }>;
    /** File a wrapper (04_cex6) in `quest`, beside the todo `nearId` (its file), through the todo writers. */
    createTodo?(quest: string, record: WrapperRecord, nearId: string): void;
    /**
     * A loop of quest `quest` enters the group `ref` (`<quest>/<id>`) in run `run`: its review todo when the setting
     * says so (07_cex9, services/reviewTodos.ts); a group held by another quest is reviewed by that quest.
     */
    ensureReviewTodo?(quest: string, ref: string, run: string): void;
    /** Set a todo's status (a wrapper's end). */
    setTodoStatus?(quest: string, id: string, status: 'completed' | 'cancelled'): void;
    /** Take a wrapper's members out and move it to the `-deleted` sibling of its file. */
    deleteTodo?(quest: string, id: string): void;
    /** The date code of ids (tomAi_generateIdPrefix). */
    idPrefix?(): string;
    /**
     * Built-in variables the item's `when:` conditions read besides its entry's variables (the entry's win): the
     * revisioning mode of the item's todo (`revisioning-mode`, `revisioning-mode-source`).
     */
    builtInVariables?(item: ProcessQueueItem, quest: string): Readonly<Record<string, string>>;
    /**
     * The phase hold of a release phase todo (08_cex12; utils/releaseTodoPlan.ts `phaseHoldVerdict`, read from the todo
     * files of every quest): before phase `phase` (0 the first) of `phaseTodo` of quest `quest`.
     */
    phaseHold?(quest: string, phaseTodo: string, phase: number): { verdict: 'release' } | { verdict: 'wait'; text: string } | { verdict: 'inconsistent'; reason: string };
    /** An inconsistent phase hold stopped the item: an event to the release's `release_master`. */
    phaseHoldInconsistent?(quest: string, phaseTodo: string, reason: string): void;
    now(): Date;
}

/** What the service reads of a queue item. */
export interface ProcessQueueItem {
    id: string;
    status: string;
    run?: string;
    session?: string;
    process?: QueuedProcess;
    processProgress?: ProcessProgress;
    processHold?: ProcessHold;
    processChild?: ProcessChild;
    queuedByItem?: string;
    message?: boolean;
    sendBetween?: boolean;
}

export type StartResult =
    | { kind: 'started'; created: boolean }
    /** The todo it was queued for is done already: the item ends without prompts (04_cex6). */
    | { kind: 'finished'; reason: string }
    | { kind: 'refused'; reason: string }
    | { kind: 'hold'; hold: ProcessHold };

/** One option of a decision the user takes for a process item. */
export interface ProcessDecisionOption {
    label: string;
    /** The move's kind, or `confirm` for a user step. */
    kind: string;
}

const DONE_STATUSES = new Set(['completed', 'cancelled']);

const emptyProgress = (): ProcessProgress => ({ status: 'running', prompts: 0, levels: [] });

export class QueuedProcessService {
    constructor(private readonly ports: QueuedProcessPorts) {}

    /** The todo of `item` (its record) and the entry of its process; undefined when the todo is gone. */
    private _todo(item: ProcessQueueItem, quest: string): { record: ProcessTodoRecord; entry: TodoProcessEntry | undefined } | undefined {
        if (!item.process) { return undefined; }
        const [q, id] = processTodoOf(item.process, quest);
        const record = this.ports.readTodo(q, id);
        return record ? { record, entry: entryOf(record.entries, item.process.id) } : undefined;
    }

    /**
     * The process-type level of the prompts `item` sends (07_cex5, utils/aspectChainLevels.ts processTypeLevel): the
     * type of the process running at the top of its stack, the stack's `guidelines` entries for that type (the bottom,
     * top-level process's first), and the group and the todo the running level works on (`<quest>/<id>`: a loop
     * member's from its level's inputs, the item's own todo for the bottom level). Undefined when it runs no process.
     */
    guidelineContext(item: ProcessQueueItem, quest: string): ProcessGuidelineContext | undefined {
        const todo = this._todo(item, quest);
        return todo ? this._guidelineContextOf(todo.entry, `${todo.record.quest}/${todo.record.id}`) : undefined;
    }

    /** The same for the process `process` on the todo `quest`/`todoId` (a Proceed prompt of that todo's process). */
    guidelineContextOfTodo(quest: string, todoId: string, process: string): ProcessGuidelineContext | undefined {
        const record = this.ports.readTodo(quest, todoId);
        return record ? this._guidelineContextOf(entryOf(record.entries, process), `${record.quest}/${record.id}`) : undefined;
    }

    private _guidelineContextOf(entry: TodoProcessEntry | undefined, ownRef: string): ProcessGuidelineContext | undefined {
        const stack = entryStack(entry);
        if (!stack?.levels.length) { return undefined; }
        const defs = stack.levels.map((l) => this.ports.definition(l.process));
        const types = defs.map((d) => guidelineProcessTypeOf(inputKindOf(d)));
        const processType = types[types.length - 1];
        const guidelines = processTypeLevel(defs.map((d) => ({ guidelines: d?.guidelines })), processType);
        let groupRef: string | undefined;
        let todoRef: string | undefined;
        for (let i = stack.levels.length - 1; i >= 0; i--) {
            const type = types[i];
            if (type !== 'group' && type !== 'todo') { continue; }
            const ref = stack.levels[i].inputs?.[type] ?? (i === 0 ? ownRef : undefined);
            if (type === 'group') { groupRef ??= ref; } else { todoRef ??= ref; }
        }
        return { processType, ...(guidelines ? { guidelines } : {}), ...(groupRef ? { groupRef } : {}), ...(todoRef ? { todoRef } : {}) };
    }

    /** The runner's key of the position the item's process is at now (07_cex4: a deputy's question still current). */
    currentPositionKey(item: ProcessQueueItem, quest: string): string | undefined {
        const stack = entryStack(this._todo(item, quest)?.entry);
        return stack ? positionKey(stack.levels[stack.levels.length - 1]) : undefined;
    }

    private _hold(kind: ProcessHold['kind'], text: string): ProcessHold {
        return { kind, text, since: this.ports.now().toISOString() };
    }

    /** Why `item` may not be queued (or started); undefined when it may. */
    refusal(item: ProcessQueueItem, quest: string, otherLanes: readonly string[] = []): string | undefined {
        if (!item.process) { return undefined; }
        const todo = this._todo(item, quest);
        return processItemRefusal({ run: item.run, process: item.process, def: this.ports.definition(item.process.id), todo: todo?.record, otherLanes });
    }

    /**
     * Start (or continue) the item's process on its todo. `lane`: the queue's items (the lane is read off them);
     * `isLive(id)`: whether a queue item is still open (a `queuedBy` naming another live item holds the item).
     */
    start(item: ProcessQueueItem, quest: string, lane: readonly ProcessQueueItem[], isLive: (id: string) => boolean): StartResult {
        const refusal = this.refusal(item, quest);
        if (refusal) { return { kind: 'refused', reason: refusal }; }
        const busy = runBusyBy(lane, item);
        if (busy) { return { kind: 'hold', hold: this._hold('run-busy', `blocked by: the process item ${busy.id} runs ${busy.process!.id} in lane ${item.run}`) }; }
        // A single todo through a group process runs on a wrapper filed around it (04_cex6, utils/pseudoWrappers.ts).
        const wrapped = this._wrapBeforeStart(item, quest);
        if (wrapped) { return wrapped; }
        const { record, entry } = this._todo(item, quest)!;
        const def = this.ports.definition(item.process!.id)!;
        const stack = entryStack(entry);
        if (stack?.queuedBy && stack.queuedBy !== item.id && isLive(stack.queuedBy)) {
            return { kind: 'hold', hold: this._hold('run-busy', `blocked by: the process ${def.id} on ${record.quest}/${record.id} is driven by the item ${stack.queuedBy}`) };
        }
        const progress = item.processProgress?.started ? item.processProgress : undefined;
        if (progress && stack?.queuedBy === item.id) { return { kind: 'started', created: progress.started!.created }; }
        const now = this.ports.now().toISOString();
        const continues = !!stack && !stack.levels[stack.levels.length - 1].completed && stack.levels[0].process === def.id;
        const base: TodoProcessEntry = entry ?? { process: def.id };
        // A group process: whether its group is a wrapper and how many todos it holds, for `when:` conditions.
        let variables = inputKindOf(def) === 'group' ? { ...(base.variables ?? {}), ...pseudoVariables(record) } : base.variables;
        // The run parameters the item's starter set (e.g. `issue-input`), those the process declares.
        const declared = Object.entries(item.process!.variables ?? {}).filter(([k]) => (def.runParameters ?? []).includes(k));
        if (declared.length) { variables = { ...(variables ?? {}), ...Object.fromEntries(declared) }; }
        // A new start at its first position as the PROCESS view starts it: phases and steps whose `when:` fails passed.
        const levels = continues
            ? stack!.levels
            : [passExcluded(def, { ...EMPTY_PROCESS_STATE }, selectProcess(def), this._conditions(item, quest, { ...base, ...(variables ? { variables } : {}) }))];
        this.ports.writeEntries(record.quest, record.id, withEntry(record.entries, { ...entryWith(base, levels, item.id), run: item.run, ...(variables ? { variables } : {}) }));
        item.processProgress = {
            ...emptyProgress(),
            ...(item.processProgress ?? {}),
            status: 'running',
            started: { created: !entry, ...(entry?.position !== undefined ? { position: entry.position } : {}), at: now },
            levels: levels.map((l) => ({ process: l.process, status: 'running' as const, prompts: 0 })),
        };
        return { kind: 'started', created: !entry };
    }

    /**
     * Before the item's first prompt: file the wrapper around a single todo queued with a group process (`item.process`
     * then names the wrapper, `wraps` the todo), refuse a release-todo process on a group or todo, and end the item
     * when its todo — or a wrapper's member — is done already. Undefined: start as usual.
     */
    private _wrapBeforeStart(item: ProcessQueueItem, quest: string): StartResult | undefined {
        const process = item.process!;
        const def = this.ports.definition(process.id);
        if (!def) { return undefined; }
        if (process.wraps) {
            if ((item.processProgress?.prompts ?? 0) > 0) { return undefined; }
            const [mq, mid] = processTodoOf({ todo: process.wraps }, quest);
            const member = this.ports.readTodo(mq, mid);
            if (member && DONE_STATUSES.has(member.status)) {
                const [wq, wid] = processTodoOf(process, quest);
                this.ports.setTodoStatus?.(wq, wid, 'completed');
                return { kind: 'finished', reason: `${mq}/${mid} is ${member.status} already: nothing to run` };
            }
            return undefined;
        }
        const [q, id] = processTodoOf(process, quest);
        const record = this.ports.readTodo(q, id);
        if (!record) { return undefined; }
        const plan = planWrapper(def, { ...record }, this.ports.idPrefix?.() ?? 'auto', (x) => !!this.ports.readTodo(record.quest, x));
        if (plan.kind === 'refuse') { return { kind: 'refused', reason: plan.reason }; }
        if (plan.kind === 'finished') { return { kind: 'finished', reason: plan.reason }; }
        if (plan.kind === 'none') { return undefined; }
        if (!this.ports.createTodo) { return { kind: 'refused', reason: `the process ${def.id} works on a group and ${record.id} is a todo, but no wrapper can be filed here` }; }
        this.ports.createTodo(record.quest, plan.wrapper, record.id);
        item.process = { ...process, todo: `${record.quest}/${plan.wrapper.id}`, wraps: `${record.quest}/${record.id}` };
        return undefined;
    }

    /** A wrapper's end (04_cex6): completed or cancelled when the item ends, deleted or cancelled when it is removed. */
    private _endWrapper(item: ProcessQueueItem, quest: string, event: 'finish' | 'removed'): void {
        const process = item.process;
        if (!process?.wraps) { return; }
        const [mq, mid] = processTodoOf({ todo: process.wraps }, quest);
        const [wq, wid] = processTodoOf(process, quest);
        const end = wrapperEnd(event, this.ports.readTodo(mq, mid)?.status, item.processProgress?.prompts ?? 0);
        if (end === 'delete') { this.ports.deleteTodo?.(wq, wid); return; }
        this.ports.setTodoStatus?.(wq, wid, end === 'complete' ? 'completed' : 'cancelled');
    }

    /** The levels of the item's process as its todo holds them now; undefined when the entry is gone. */
    levels(item: ProcessQueueItem, quest: string): { levels: ProcessState[]; queuedBy?: string } | undefined {
        const todo = this._todo(item, quest);
        return entryStack(todo?.entry);
    }

    /** The `settings` of the item's top-level process (04_cex7); undefined when it sets none. */
    settingsOf(item: ProcessQueueItem): Record<string, unknown> | undefined {
        const settings = item.process ? this.ports.definition(item.process.id)?.settings : undefined;
        return settings && Object.keys(settings).length ? settings as Record<string, unknown> : undefined;
    }

    /** Where the item's process stands, as text (`Work › Review`, `finished`, `not started`). */
    positionTextOf(item: ProcessQueueItem, quest: string): string {
        const stack = this.levels(item, quest);
        if (!stack) { return 'not started'; }
        const top = stack.levels[stack.levels.length - 1];
        if (top.completed) { return 'finished'; }
        const def = this.ports.definition(top.process);
        return def ? positionText(def, top) : [top.phase, top.step].filter(Boolean).join(' › ');
    }

    /** The conditions of the item's process: its entry's variables, then the built-in ones. */
    private _conditions(item: ProcessQueueItem, quest: string, entry: TodoProcessEntry | undefined): ConditionOptions {
        const vars = entry?.variables ?? {};
        let builtIn: Readonly<Record<string, string>> | undefined;
        const builtInOf = (): Readonly<Record<string, string>> => (builtIn ??= this.ports.builtInVariables?.(item, quest) ?? {});
        return { lookup: (name) => vars[name] ?? builtInOf()[name], processOf: (id) => this.ports.definition(id) };
    }

    /**
     * The next action of `item`. `items`: the queue (children, lane); `session`: the item's session name. `deferred`:
     * members of a loop over todos held back for a lease (rmcfollow23): the loop starts another member first.
     */
    next(item: ProcessQueueItem, quest: string, items: readonly ProcessQueueItem[], session: string, opts: { deferred?: readonly string[] } = {}): RunnerAction {
        const todo = this._todo(item, quest);
        if (!todo) { return { kind: 'error', reason: `the todo ${item.process?.todo ?? '?'} of the process item is gone` }; }
        const stack = entryStack(todo.entry);
        if (!stack) { return { kind: 'error', reason: `the todo ${todo.record.quest}/${todo.record.id} has no ${item.process!.id} entry: the process was not started or was removed` }; }
        const progress = item.processProgress ?? emptyProgress();
        const top = stack.levels[stack.levels.length - 1];
        // A process that is gone (02b_rcy1d): its entry is read-only, nothing runs it.
        if (top.process && !this.ports.definition(top.process)) {
            return { kind: 'error', reason: `flowDefinitionMissing: the process ${top.process} is gone (no valid ${top.process}.process.yaml): the entry is read-only` };
        }
        const key = positionKey(top);
        const failed = failedChildren(items, item);
        if (failed.length) {
            return { kind: 'hold', hold: 'needs-attention', text: `an item of the step failed: ${failed.map((c) => c.id).join(', ')} — resend or remove it` };
        }
        const children: RunnerChild[] = openChildren(items, item).map((c) => ({ id: c.id, status: c.status }));
        const todoStatus = todo.record.status;
        let holds: { todo?: { kind: 'decision-needed' | 'todo-blocked'; text: string }; phase?: string } | undefined = todoStatus === 'decision-needed'
            ? { todo: { kind: 'decision-needed' as const, text: `${todo.record.quest}/${todo.record.id} has open decisions` } }
            : todoStatus === 'blocked' || todo.record.blockedReason
                ? { todo: { kind: 'todo-blocked' as const, text: `${todo.record.quest}/${todo.record.id} ${todo.record.blockedReason ?? 'is blocked'}` } }
                : undefined;
        const loop = this._loopInput(item, quest, stack.levels, progress, opts.deferred);
        // The phase hold of a release phase todo (08_cex12): between its members, at its own level only.
        const phase = this._phaseHold(item, todo.record, stack.levels.length, loop?.order, progress);
        if (phase && 'inconsistent' in phase) {
            this.ports.phaseHoldInconsistent?.(todo.record.quest, todo.record.id, phase.inconsistent);
            return { kind: 'error', reason: `${PHASE_HOLD_INCONSISTENT}: ${phase.inconsistent}` };
        }
        if (phase && !holds?.todo) { holds = { ...(holds ?? {}), phase: phase.wait }; }
        const judge = progress.judge?.position === key && progress.judge.status === 'finished' ? 'finished' as const : 'none' as const;
        return nextRunnerAction({
            itemId: item.id,
            process: item.process!.id,
            defs: this.ports.definitions(),
            levels: stack.levels,
            ...(stack.queuedBy ? { queuedBy: stack.queuedBy } : {}),
            ...(progress.sent ? { sent: progress.sent } : {}),
            children,
            ...(holds ? { holds } : {}),
            ...(loop ? { loop } : {}),
            judge,
            // Subprocesses the step's prompt suggested (07_cex4): the deputy chooses among them.
            ...(top.suggestions?.length && !top.decision ? { suggestions: top.suggestions.map((s) => ({ process: s.process, reason: s.reason, ...(s.followUp ? { followUp: s.followUp } : {}) })) } : {}),
            session,
            ...(todo.record.review ? { reviewTodo: true } : {}),
            ...(item.run ? { run: item.run } : {}),
            conditions: this._conditions(item, quest, todo.entry),
            now: this.ports.now(),
        });
    }

    /**
     * **Cancel group** of a failed release phase todo's process item (08_cex13): the member its loop runs (the level
     * above the bottom) is ended as aborted with every level above it, marked finished as cancelled in the loop's
     * progress, and the failed prompt dropped; the bottom loop goes on with the next member. The caller sets the
     * member and its open todos cancelled. Answers the member's ref.
     */
    cancelRunningMember(item: ProcessQueueItem, quest: string): { ok: true; member: string } | { ok: false; reason: string } {
        const todo = this._todo(item, quest);
        const stack = entryStack(todo?.entry);
        if (!todo || !stack) { return { ok: false, reason: 'the process item has no process on its todo' }; }
        if (stack.levels.length < 2) { return { ok: false, reason: 'no member is running: the item stands at its own level' }; }
        const member = this.levelTodoRef(item, quest, stack.levels, 1);
        let levels: ProcessState[] = [...stack.levels];
        while (levels.length > 1) {
            const ended = endNestedLevel(levels, this.ports.definitions(), 'aborted', this.ports.now());
            if ('error' in ended) { return { ok: false, reason: ended.error }; }
            levels = ended.levels;
        }
        this.ports.writeEntries(todo.record.quest, todo.record.id, withEntry(todo.record.entries, entryWith(todo.entry!, levels, item.id, this._move('user'))));
        const progress = item.processProgress ?? emptyProgress();
        const key = positionKey(levels[0]);
        const loop = progress.loops?.[key];
        const { sent: _sent, ...rest } = progress;
        item.processProgress = {
            ...rest,
            ...(loop ? { loops: { ...progress.loops, [key]: { ...loop, finished: { ...loop.finished, [member]: 'cancelled' } } } } : {}),
        };
        return { ok: true, member };
    }

    /** Where the item's phase hold stands (its release phase todo and the phase), for Proceed anyway; undefined: none. */
    phaseHoldPoint(item: ProcessQueueItem, quest: string): { phaseTodo: string; phase: number; key: string } | undefined {
        const todo = this._todo(item, quest);
        const stack = entryStack(todo?.entry);
        if (!todo || !stack || todo.record.groupKind !== 'release_phase' || stack.levels.length !== 1) { return undefined; }
        const order = this._loopInput(item, quest, stack.levels, item.processProgress ?? emptyProgress())?.order;
        const phase = nextOwnPhase(order);
        return { phaseTodo: todo.record.id, phase, key: phaseHoldKey(todo.record.id, phase) };
    }

    /**
     * The phase hold of the item's release phase todo, at its own level (no member's level running): before the phase
     * of the next own member the walk order starts (its first phase before anything started), unless the user passed
     * it with Proceed anyway. Undefined: no hold (not a release phase todo, released, or passed).
     */
    private _phaseHold(item: ProcessQueueItem, record: ProcessTodoRecord, depth: number, order: GroupWalkOrder | undefined, progress: ProcessProgress): { wait: string } | { inconsistent: string } | undefined {
        if (record.groupKind !== 'release_phase' || depth !== 1 || !this.ports.phaseHold) { return undefined; }
        const phase = nextOwnPhase(order);
        if (progress.phaseHoldPassed?.includes(phaseHoldKey(record.id, phase))) { return undefined; }
        const v = this.ports.phaseHold(record.quest, record.id, phase);
        if (v.verdict === 'inconsistent') { return { inconsistent: v.reason }; }
        return v.verdict === 'wait' ? { wait: `⏸ ${v.text}` } : undefined;
    }

    /** The todo a level works on: its `todo` / `group` input, else (the bottom level) the item's todo. */
    levelTodoRef(item: ProcessQueueItem, quest: string, levels: readonly ProcessState[], depth = levels.length - 1): string {
        const inputs = levels[depth]?.inputs ?? {};
        const ref = inputs.todo ?? inputs.group;
        if (ref) { return ref; }
        const [q, id] = processTodoOf(item.process!, quest);
        return `${q}/${id}`;
    }

    /**
     * The members a loop over todos at the item's running level may start now, in the loop's order (rmcfollow23): the
     * member it reaches, then each next one it would start while the ones before it are held back (nextLoopMember with
     * `deferred`) — never into the next phase, never past a member it holds at. `candidate` false: a member that
     * waits for an earlier one (`waitsFor(member, earlierRefs)`), passed over but never started ahead of it. Empty:
     * no loop over todos runs there.
     */
    loopLeaseOrder(item: ProcessQueueItem, quest: string, waitsFor: (member: WalkMember, earlier: readonly string[]) => boolean): Array<{ ref: string; candidate: boolean }> {
        const stack = entryStack(this._todo(item, quest)?.entry);
        if (!stack) { return []; }
        const top = stack.levels[stack.levels.length - 1];
        const loop = this._loopDefAt(top);
        if (!loop || loop.over !== 'todos') { return []; }
        const input = this._loopInput(item, quest, stack.levels, item.processProgress ?? emptyProgress());
        if (!input) { return []; }
        const out: Array<{ ref: string; candidate: boolean }> = [];
        for (let guard = 0; guard <= input.order.members.length; guard++) {
            const refs = out.map((e) => e.ref);
            const next = nextLoopMember(loop, input.order, input.progress, input.isEmptyGroup, refs);
            if (next.kind !== 'member' || refs.includes(next.member.ref)) { break; }
            out.push({ ref: next.member.ref, candidate: !refs.length || !waitsFor(next.member, refs) });
        }
        return out;
    }

    /** The loop of the step `top` stands at (not at its decision point). */
    private _loopDefAt(top: ProcessState): ProcessLoop | undefined {
        if (top.decision) { return undefined; }
        const def = this.ports.definition(top.process);
        return (def?.phases.find((p) => p.id === top.phase)?.steps.find((s) => s.id === top.step) as { loop?: ProcessLoop } | undefined)?.loop;
    }

    private _loopInput(item: ProcessQueueItem, quest: string, levels: readonly ProcessState[], progress: ProcessProgress, deferred?: readonly string[]) {
        const top = levels[levels.length - 1];
        if (!this._loopDefAt(top)) { return undefined; }
        const ref = this.levelTodoRef(item, quest, levels);
        const key = positionKey(top);
        // The group's work starts when the loop enters it: its review todo first, so the loop walks it last (07_cex9).
        if (!progress.loops?.[key]) { this.ports.ensureReviewTodo?.(quest, ref, item.run ?? 'default'); }
        const read = this.ports.walkOrder(ref);
        if (!read) { return undefined; }
        // A release phase todo's phase hold passed by hand (08_cex12): the walk goes on past that phase's open holds.
        const passed = levels.length === 1 ? passedPhase(progress, ref) : undefined;
        const order = passed === undefined ? read : passPhasesUpTo(read, passed);
        const loopProgress: LoopProgress = progress.loops?.[key] ?? { finished: {}, iterations: 0, startMembers: openMembers(order) };
        return { order, progress: loopProgress, ...(this.ports.isEmptyGroup ? { isEmptyGroup: this.ports.isEmptyGroup } : {}), ...(deferred?.length ? { deferred } : {}) };
    }

    /** The input template the next prompt of `levels`' top level goes out with: once per level. */
    /**
     * The queued prompt a prompt process works on (05_cex3): its text, sent before the first prompt of the item's own
     * process (level 0) only; undefined after that, for another input or a nested level.
     */
    promptInput(item: ProcessQueueItem, levels: readonly ProcessState[]): string | undefined {
        const input = item.process?.input;
        if (levels.length !== 1 || input?.kind !== 'prompt' || !input.text) { return undefined; }
        return item.processProgress?.inputSent?.includes(`0:${levels[0].process}`) ? undefined : input.text;
    }

    inputTemplate(item: ProcessQueueItem, levels: readonly ProcessState[]): string | undefined {
        const depth = levels.length - 1;
        const top = levels[depth];
        const levelKey = `${depth}:${top.process}`;
        if (item.processProgress?.inputSent?.includes(levelKey)) { return undefined; }
        return this.ports.definition(top.process)?.input?.template;
    }

    /** Record that the prompt at `position` went out (answer pending), with the input template of its level. */
    promptSent(item: ProcessQueueItem, levels: readonly ProcessState[], position: string): void {
        const progress = item.processProgress ?? emptyProgress();
        const depth = levels.length - 1;
        const levelKey = `${depth}:${levels[depth].process}`;
        const lv = progress.levels[depth];
        item.processProgress = {
            ...progress,
            prompts: progress.prompts + 1,
            sent: { position, answer: 'pending' },
            inputSent: [...new Set([...(progress.inputSent ?? []), levelKey])],
            levels: progress.levels.map((l, i) => (i === depth && lv ? { ...l, prompts: l.prompts + 1 } : l)),
        };
    }

    /** Record the answer of the prompt in flight. */
    answered(item: ProcessQueueItem, ok: boolean): void {
        const p = item.processProgress;
        if (!p?.sent) { return; }
        item.processProgress = { ...p, sent: { ...p.sent, answer: ok ? 'answered' : 'failed' } };
    }

    /** The judge of the position `position` was queued as the child `child`. */
    judgeQueued(item: ProcessQueueItem, position: string, child: string): void {
        item.processProgress = { ...(item.processProgress ?? emptyProgress()), judge: { position, status: 'queued', item: child } };
    }

    /** The judge's child has run: what follows is the user's when the state did not move. */
    judgeFinished(item: ProcessQueueItem): void {
        const p = item.processProgress;
        if (p?.judge?.status === 'queued') { item.processProgress = { ...p, judge: { ...p.judge, status: 'finished' } }; }
    }

    /**
     * Write a move into the todo's entry (re-read now) and the item's progress. Refused when the entry is gone or
     * another item drives it now.
     */
    applyMove(item: ProcessQueueItem, quest: string, action: Extract<RunnerAction, { kind: 'move' }>): { ok: true } | { ok: false; reason: string } {
        const todo = this._todo(item, quest);
        const stack = entryStack(todo?.entry);
        if (!todo || !todo.entry || !stack) { return { ok: false, reason: 'the todo\'s process entry is gone' }; }
        if (stack.queuedBy !== item.id) { return { ok: false, reason: `the process is driven by ${stack.queuedBy ? `the item ${stack.queuedBy}` : 'nobody'} now` }; }
        // The runner's move after an answer: the agent's turn made it.
        this.ports.writeEntries(todo.record.quest, todo.record.id, withEntry(todo.record.entries, entryWith(todo.entry, action.levels, item.id, this._move('agent'))));
        const progress = item.processProgress ?? emptyProgress();
        const before = stack.levels;
        let levels = [...progress.levels];
        if (action.levels.length > before.length) {
            for (const l of action.levels.slice(before.length)) { levels.push({ process: l.process, status: 'running', prompts: 0 }); }
        } else if (action.levels.length < before.length) {
            // The levels that ended are the last ones still running.
            let ended = before.length - action.levels.length;
            for (let i = levels.length - 1; i >= 0 && ended > 0; i--) {
                if (levels[i].status === 'running') { levels[i] = { ...levels[i], status: 'finished' }; ended--; }
            }
        }
        let loops = progress.loops;
        if (action.member) {
            const parent = action.levels[action.levels.length - 2];
            loops = { ...(loops ?? {}), [positionKey({ ...parent, decision: undefined, nestedEnded: undefined })]: action.member.progress };
        }
        if (action.ended) {
            const parent = action.levels[action.levels.length - 1];
            const parentKey = positionKey(parent);
            const ref = action.ended.inputs?.todo ?? action.ended.inputs?.group;
            const lp = loops?.[parentKey];
            if (ref && lp) {
                const slash = ref.indexOf('/');
                const status = (slash > 0 ? this.ports.readTodo(ref.slice(0, slash), ref.slice(slash + 1))?.status : undefined) ?? 'completed';
                loops = { ...loops, [parentKey]: loopFinished(lp, [{ ref, status }]) };
            }
        }
        // A move leaves the position: what was sent there is settled.
        const moved = positionKey(action.levels[action.levels.length - 1]) !== positionKey(before[before.length - 1]);
        const { sent: _sent, judge: _judge, ...rest } = progress;
        item.processProgress = {
            ...rest,
            levels,
            ...(loops ? { loops } : {}),
            ...(!moved && progress.sent ? { sent: progress.sent } : {}),
            ...(!moved && progress.judge ? { judge: progress.judge } : {}),
        };
        return { ok: true };
    }

    /** The process ended: the entry keeps its completed position, without the item's mark. */
    finish(item: ProcessQueueItem, quest: string): void {
        const todo = this._todo(item, quest);
        const stack = entryStack(todo?.entry);
        if (todo?.entry && stack && stack.queuedBy === item.id) {
            this.ports.writeEntries(todo.record.quest, todo.record.id, withEntry(todo.record.entries, entryWith(todo.entry, stack.levels)));
        }
        const p = item.processProgress ?? emptyProgress();
        item.processProgress = { ...p, status: 'finished', levels: p.levels.map((l) => (l.status === 'running' ? { ...l, status: 'finished' as const } : l)) };
        delete item.processHold;
        this._endWrapper(item, quest, 'finish');
    }

    /**
     * Abort: the todo's entry goes back to where the item found it — removed when the item created it, its earlier
     * position (unmarked) otherwise. Answers what it did.
     */
    abort(item: ProcessQueueItem, quest: string): 'removed' | 'restored' | 'untouched' {
        const p = item.processProgress ?? emptyProgress();
        item.processProgress = { ...p, status: 'aborted', levels: p.levels.map((l) => (l.status === 'running' ? { ...l, status: 'aborted' as const } : l)) };
        delete item.processHold;
        const outcome = this._abortEntry(item, quest, p);
        // A wrapper goes with its item: moved to the -deleted sibling before the first prompt, cancelled after it.
        this._endWrapper(item, quest, 'removed');
        return outcome;
    }

    private _abortEntry(item: ProcessQueueItem, quest: string, p: ProcessProgress): 'removed' | 'restored' | 'untouched' {
        const todo = this._todo(item, quest);
        const stack = entryStack(todo?.entry);
        if (!todo?.entry || !stack || stack.queuedBy !== item.id || !p.started) { return 'untouched'; }
        if (p.started.created) {
            this.ports.writeEntries(todo.record.quest, todo.record.id, withoutEntry(todo.record.entries, todo.entry.process));
            return 'removed';
        }
        const { queuedBy: _q, ...earlier } = (p.started.position ?? {}) as Record<string, unknown>;
        this.ports.writeEntries(todo.record.quest, todo.record.id, withEntry(todo.record.entries, { ...todo.entry, position: earlier }));
        return 'restored';
    }

    /** The choices of the decision the item waits at (a gate, a decision, a nested end), or the user step to confirm. */
    /** A move of the process now, made by `by` (recorded in the entry's history, 05_cex4). */
    private _move(by: ProcessMover): EntryMove {
        return { at: this.ports.now().toISOString(), by };
    }

    decisionOptions(item: ProcessQueueItem, quest: string): { message: string; detail: string; options: ProcessDecisionOption[] } | undefined {
        const todo = this._todo(item, quest);
        const stack = entryStack(todo?.entry);
        if (!stack) { return undefined; }
        const top = stack.levels[stack.levels.length - 1];
        const def = this.ports.definition(top.process);
        if (!def) { return undefined; }
        const user = userActionConfirmation(def, top);
        if (user && !top.decision) { return { message: user.message, detail: user.detail, options: [{ label: 'Done', kind: 'confirm' }] }; }
        // Subprocesses the step suggested (07_cex4): start one, or none.
        if (top.suggestions?.length && !top.decision) {
            return {
                message: `${positionText(def, top)} suggests subprocesses: start one, or none`,
                detail: top.suggestions.map((s) => `- ${s.process}${s.followUp ? ` (follow-up ${s.followUp})` : ''}: ${s.reason}`).join('\n'),
                options: [...top.suggestions.map((s) => ({ label: `Start ${s.process}`, kind: `subprocess:${s.process}` })), { label: 'None', kind: 'subprocess:none' }],
            };
        }
        const dialog = decisionDialog(def, top, this._conditions(item, quest, todo?.entry));
        if (!dialog) { return undefined; }
        return { message: dialog.message, detail: dialog.detail, options: dialog.options.map((o) => ({ label: o.label, kind: o.kind })) };
    }

    /**
     * Take a decision for the item's process: an option by its label or kind (`confirm` for a user step). The entry
     * moves; the item's hold is lifted. Refused when nothing is to decide or the option is unknown.
     */
    decide(item: ProcessQueueItem, quest: string, choice: string, by: ProcessMover = 'user'): { ok: true; position: string } | { ok: false; reason: string } {
        const todo = this._todo(item, quest);
        const stack = entryStack(todo?.entry);
        if (!todo?.entry || !stack) { return { ok: false, reason: 'the todo\'s process entry is gone' }; }
        const top = stack.levels[stack.levels.length - 1];
        const def = this.ports.definition(top.process);
        if (!def) { return { ok: false, reason: `no process "${top.process}"` }; }
        const conditions = this._conditions(item, quest, todo.entry);
        // A choice among the step's suggested subprocesses (07_cex4): start one as a nested level, or none.
        if (top.suggestions?.length && !top.decision) { return this._chooseSuggestion(item, todo, stack, top, choice, by); }
        let target: ProcessState | undefined;
        if (userActionAt(def, top) && !top.decision) {
            if (choice !== 'confirm' && choice !== 'Done') { return { ok: false, reason: 'a user step is confirmed (choice "confirm")' }; }
            target = availableMoves(def, top, conditions).find((m) => m.kind === 'proceed')?.target;
        } else {
            const options = decisionAt(def, top, conditions)?.options ?? [];
            if (!options.length) { return { ok: false, reason: `nothing to decide at ${positionText(def, top)}` }; }
            const picked = options.find((o) => o.label === choice) ?? options.find((o) => o.kind === choice) ?? options.find((o) => o.key === choice);
            if (!picked) { return { ok: false, reason: `"${choice}" is none of: ${options.map((o) => o.label).join(' | ')}` }; }
            target = picked.target;
        }
        if (!target) { return { ok: false, reason: `no way on from ${positionText(def, top)}` }; }
        const levels = [...stack.levels.slice(0, -1), target];
        this.ports.writeEntries(todo.record.quest, todo.record.id, withEntry(todo.record.entries, entryWith(todo.entry, levels, stack.queuedBy, this._move(by))));
        delete item.processHold;
        return { ok: true, position: positionText(def, target) };
    }

    /** Start the suggested subprocess `choice` (its process id, `Start <id>`, `subprocess:<id>`), or none. */
    private _chooseSuggestion(
        item: ProcessQueueItem, todo: { record: ProcessTodoRecord; entry: TodoProcessEntry | undefined }, stack: { levels: ProcessState[]; queuedBy?: string },
        top: ProcessState, choice: string, by: ProcessMover,
    ): { ok: true; position: string } | { ok: false; reason: string } {
        // `subprocess:<id>|<followUp>` (tomAi_chooseSubprocess) names the follow-up; otherwise the suggestion's own.
        const [named, followUpGiven] = choice.split('|');
        const wanted = named.replace(/^subprocess:/, '').replace(/^Start /, '').trim();
        const def = this.ports.definition(top.process)!;
        if (wanted === 'none' || wanted === 'None') {
            const { suggestions: _s, suggestionsDue: _d, ...without } = top;
            this.ports.writeEntries(todo.record.quest, todo.record.id, withEntry(todo.record.entries, entryWith(todo.entry!, [...stack.levels.slice(0, -1), without], stack.queuedBy, this._move(by))));
            delete item.processHold;
            return { ok: true, position: `${positionText(def, top)} (no subprocess)` };
        }
        const suggestion = (top.suggestions ?? []).find((s) => s.process === wanted);
        if (!suggestion) { return { ok: false, reason: `"${choice}" is none of the suggestions: ${(top.suggestions ?? []).map((s) => s.process).join(', ')}, or none` }; }
        const inner = this.ports.definition(suggestion.process);
        if (!inner) { return { ok: false, reason: `no process "${suggestion.process}"` }; }
        const followUp = (['go-on', 'run-again', 'ask'].includes(followUpGiven ?? '') ? followUpGiven : suggestion.followUp ?? 'go-on') as 'go-on' | 'run-again' | 'ask';
        const levels = pushNestedLevel(stack.levels, inner, suggestion.kind, followUp, this.ports.now());
        this.ports.writeEntries(todo.record.quest, todo.record.id, withEntry(todo.record.entries, entryWith(todo.entry!, levels, stack.queuedBy, this._move(by))));
        delete item.processHold;
        return { ok: true, position: `${suggestion.process} started from ${positionText(def, top)}` };
    }

    /**
     * What a deputy needs to decide at the item's position (07_cex4): the definition's keys (`decidedBy`, `userFirst`,
     * `deputy`), the choices, the step's last answer, a repeat's iteration and cap, the suggestions.
     */
    deputyContext(item: ProcessQueueItem, quest: string, decision: 'gate' | 'repeat' | 'decision' | 'subprocess'): DeputyContext | undefined {
        const todo = this._todo(item, quest);
        const stack = entryStack(todo?.entry);
        if (!stack) { return undefined; }
        const top = stack.levels[stack.levels.length - 1];
        const def = this.ports.definition(top.process);
        if (!def) { return undefined; }
        const phase = findPhase(def, top.phase);
        const step = phase ? findStep(phase, top.step) : undefined;
        const spec: ProcessDecidedBy | undefined = decision === 'gate' ? phase?.gate
            : decision === 'decision' ? decisionStepAt(def, { ...top, decision: undefined })?.spec
                : (step as ProcessDecidedBy | undefined);
        const options = this.decisionOptions(item, quest)?.options ?? [];
        const history = item.processProgress?.history ?? [];
        const lastAnswer = [...history].reverse().find((h) => h.kind === 'prompt' && typeof h.answer === 'string')?.answer;
        const repeatable = (step as { maxIterations?: number } | undefined)?.maxIterations ?? (phase as { maxIterations?: number } | undefined)?.maxIterations;
        return {
            position: positionText(def, top), process: def.id, todo: item.process?.todo ?? '', spec,
            choices: options.map((o) => o.label),
            ...(lastAnswer ? { lastAnswer } : {}),
            ...(decision === 'repeat' ? { iteration: top.stepIteration, ...(repeatable ? { cap: repeatable } : {}) } : {}),
            ...(decision === 'subprocess' ? { suggestions: (top.suggestions ?? []).map((s) => ({ process: s.process, reason: s.reason, ...(s.followUp ? { followUp: s.followUp } : {}) })) } : {}),
        };
    }

    /**
     * Move the running level of the item's process by hand (tomAi_setProcessState from a prompt of the item or of
     * its child): `change` as the PROCESS machinery applies it. The item keeps driving it.
     */
    setState(item: ProcessQueueItem, quest: string, change: ProcessChange, by: ProcessMover = 'agent'): { ok: true; state: ProcessState } | { ok: false; reason: string } {
        const todo = this._todo(item, quest);
        const stack = entryStack(todo?.entry);
        if (!todo?.entry || !stack) { return { ok: false, reason: 'the todo\'s process entry is gone' }; }
        if (change.process !== undefined) { return { ok: false, reason: 'a process item\'s process is not switched: abort it and queue another' }; }
        const top = stack.levels[stack.levels.length - 1];
        const result = applyProcessChange(top, this.ports.definitions(), change);
        if (!result.ok) { return { ok: false, reason: result.error }; }
        this.ports.writeEntries(todo.record.quest, todo.record.id, withEntry(todo.record.entries, entryWith(todo.entry, [...stack.levels.slice(0, -1), result.state], stack.queuedBy, this._move(by))));
        delete item.processHold;
        return { ok: true, state: result.state };
    }

    /** Clear every `queuedBy` of `quest` naming no live item. Answers the todos cleared. */
    clearStale(quest: string, isLive: (id: string) => boolean): string[] {
        const cleared: string[] = [];
        for (const t of this.ports.todosWithEntries?.(quest) ?? []) {
            let entries = t.entries;
            let changed = false;
            for (const e of t.entries) {
                const stack = entryStack(e);
                if (stack?.queuedBy && !isLive(stack.queuedBy)) {
                    entries = withEntry(entries, entryWith(e, stack.levels));
                    changed = true;
                }
            }
            if (changed) { this.ports.writeEntries(quest, t.id, entries); cleared.push(t.id); }
        }
        return cleared;
    }
}

/** The key of a phase hold the user passed (`ProcessProgress.phaseHoldPassed`). */
export function phaseHoldKey(phaseTodo: string, phase: number): string {
    return `${phaseTodo}#${phase}`;
}

/** The phase of the next own member a release phase todo's walk starts (its first phase before anything started). */
function nextOwnPhase(order: GroupWalkOrder | undefined): number {
    return order?.members.find((m) => m.where === 'walked' && m.state !== 'done' && m.state !== 'missing' && m.state !== 'excluded')?.phase ?? 0;
}

/** How a runner error from an inconsistent phase hold begins: no retry can help, the plan has to be fixed. */
export const PHASE_HOLD_INCONSISTENT = 'the phase hold is inconsistent';

/** The highest phase of the release phase todo `ref` (`<quest>/<id>`) whose hold the user passed; undefined: none. */
function passedPhase(progress: ProcessProgress, ref: string): number | undefined {
    const id = ref.slice(ref.indexOf('/') + 1);
    const phases = (progress.phaseHoldPassed ?? []).filter((k) => k.startsWith(`${id}#`)).map((k) => Number(k.slice(id.length + 1))).filter(Number.isInteger);
    return phases.length ? Math.max(...phases) : undefined;
}
