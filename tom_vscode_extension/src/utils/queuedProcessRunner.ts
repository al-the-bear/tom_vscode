/**
 * The queued-process runner (collab_execution part queued-processes, 04_cex3): what a process item does next. From
 * the definitions, the run's process stack, the todos as they stand (the loop's walk order), the children's states and
 * the last answer it answers one action ({@link RunnerAction}):
 *
 * - **send** the position's prompt, in the item's session unless the position names a `session` of its own (a review
 *   todo runs in the reviewer's fresh session; the judge item is queued separately);
 * - **wait** for the answer or for the step's **children** (the judge item of a gate is one); a child's Wait holds;
 * - run the **between-prompts slot**: the message items at the front of the lane, then an item placed *next*;
 * - **ask the user** at a user-action step, at a gate or decision marked for the user, and when a judge did not decide;
 * - queue the **judge** at a gate an agent passes;
 * - **move** the stack: a step done (its prompt answered, its children done) proceeds — decision steps in `auto` /
 *   `judge` mode and goto steps through the PROCESS machinery's own proceed (utils/processDefinition.ts) —, a level's
 *   end goes on, a loop starts its next member as a nested level or goes past the loop step, a finished nested level
 *   ends (utils/processStack.ts), a run without a process starts the item's process;
 * - **hold** with its kind (`run-busy`, the todo holds, a lease wait, a phase hold, a child's Wait, needs attention);
 * - **finished**, or an **error** with its reason (an unknown process, a position the definition no longer has, a
 *   failed prompt).
 *
 * Pure: everything comes in {@link RunnerInput}; the caller (services/queuedProcessService.ts) applies the action.
 */

import { positionPrompts, positionText } from './processActionPrompt';
import {
    EMPTY_PROCESS_STATE, availableMoves, deciderOf, decisionStepAt, effectiveSession, findPhase, findStep, findSubstep, passExcluded, selectProcess, userActionAt,
    type ConditionOptions, type ProcessDefinition, type ProcessLoop, type ProcessMoveKind, type ProcessState,
} from './processDefinition';
import { endNestedLevel, pushNestedLevel } from './processStack';
import { loopStarted, nextLoopMember, type LoopProgress } from './processLoop';
import type { GroupWalkOrder, WalkMember } from './todoWalkOrder';

/** A child of the current step (an item a prompt of the process item queued into its own lane; the judge item). */
export interface RunnerChild {
    id: string;
    status: string;
    /** A Wait for notifications: the names it waits for and how many are there. */
    wait?: { names: string[]; done: number };
}

export interface RunnerInput {
    /** The process item. */
    itemId: string;
    /** The process the item runs. */
    process: string;
    /** The definitions by id: the item's process and those its loops and subprocesses name. */
    defs: ReadonlyMap<string, ProcessDefinition>;
    /** The run's process stack, bottom first; [] (or a bottom without a process): the run has none. */
    levels: readonly ProcessState[];
    /** Who set the run's process: the item that runs it (`queuedBy`), else a user-led process. */
    queuedBy?: string;
    /** The prompt sent at the top level's position (its {@link positionKey}), with its answer's state. */
    sent?: { position: string; answer: 'pending' | 'answered' | 'failed' };
    /** The current step's children. */
    children?: readonly RunnerChild[];
    /** The between-prompts slot: message items at the front of the lane, items placed next. */
    slot?: { messages?: readonly string[]; next?: readonly string[] };
    /** Holds the caller knows of: a lease wait, a phase hold, a todo hold of the item's todo. */
    holds?: { lease?: string; phase?: string; todo?: { kind: 'todo-blocked' | 'decision-needed'; text: string } };
    /** The loop at the position: the walk order of the loop's input (re-read now) and this item's progress. */
    /** `deferred`: members held back for a lease (utils/processLoop.ts nextLoopMember). */
    loop?: { order: GroupWalkOrder; progress: LoopProgress; isEmptyGroup?: (member: WalkMember) => boolean; deferred?: readonly string[] };
    /** The judge of the gate at the position: not queued yet, or queued and finished without deciding. */
    judge?: 'none' | 'finished';
    /** Subprocesses the step's prompt suggested at the position, not yet chosen among (07_cex4). */
    suggestions?: ReadonlyArray<{ process: string; reason?: string; followUp?: string }>;
    /** The item's session. */
    session: string;
    /** The todo the top level runs on, when it is a review todo (the reviewer's fresh session). */
    reviewTodo?: boolean;
    /** The run (for a position's own session name). */
    run?: string;
    conditions?: ConditionOptions;
    now?: Date;
}

export type RunnerHold = 'run-busy' | 'todo-blocked' | 'decision-needed' | 'lease-wait' | 'phase-hold' | 'wait' | 'needs-attention';

export type RunnerAction =
    | { kind: 'send'; prompt: string; position: string; session: { name: string; own: 'item' | 'position' | 'review' } }
    | { kind: 'wait-answer'; position: string }
    | { kind: 'wait-children'; ids: string[] }
    | { kind: 'slot'; entries: Array<{ id: string; why: 'message' | 'next' }> }
    | { kind: 'ask-user'; what: 'user-step' | 'gate' | 'decision' | 'subprocess'; position: string }
    /** A decision a deputy takes (07_cex4): the judge by default, or the deputy the definition names. */
    | { kind: 'judge'; position: string; decision: 'gate' | 'repeat' | 'decision' | 'subprocess' }
    | {
        kind: 'move'; why: string; levels: ProcessState[]; move?: ProcessMoveKind;
        /** A loop's member started (a nested level): the member, whether it runs as a one-member group, the progress after. */
        member?: { member: WalkMember; pseudoGroup: boolean; progress: LoopProgress };
        /** A nested level ended: the level as it ended (a loop's member: record it finished, utils/processLoop.ts loopFinished). */
        ended?: ProcessState;
        notes?: string[];
    }
    | { kind: 'hold'; hold: RunnerHold; text: string; notes?: string[] }
    | { kind: 'finished' }
    | { kind: 'error'; reason: string };

/** A position as one key: phase, step and sub-step with their iterations (what a sent prompt is matched by). */
export function positionKey(s: ProcessState): string {
    return `${s.process}:${s.phase}#${s.phaseIteration}/${s.step}#${s.stepIteration}/${s.substep}#${s.substepIteration}`;
}

/** Why `state` is no position of `def` (a definition changed under it); undefined when it is one. */
export function invalidPosition(def: ProcessDefinition, state: ProcessState): string | undefined {
    if (state.completed) { return undefined; }
    const phase = findPhase(def, state.phase);
    if (!phase) { return `the phase "${state.phase}" no longer exists in ${def.id}`; }
    const step = findStep(phase, state.step);
    if (!step) { return `the step "${state.step}" no longer exists in ${def.id} › ${phase.id}`; }
    if (state.substep && !findSubstep(step, state.substep)) { return `the sub-step "${state.substep}" no longer exists in ${def.id} › ${phase.id} › ${step.id}`; }
    return undefined;
}

/** The loop step at `state`, if its step is one. */
function loopAt(def: ProcessDefinition, state: ProcessState): ProcessLoop | undefined {
    const step = findStep(findPhase(def, state.phase), state.step);
    return (step as { loop?: ProcessLoop } | undefined)?.loop;
}

const replaceTop = (levels: readonly ProcessState[], top: ProcessState): ProcessState[] => [...levels.slice(0, -1), top];

/** The proceed move from `state` (its decision mark taken off for a loop step), as the PROCESS machinery computes it. */
function proceedFrom(def: ProcessDefinition, state: ProcessState, conditions: ConditionOptions): ProcessState | undefined {
    return availableMoves(def, state, conditions).find((m) => m.kind === 'proceed')?.target;
}

/** The next action of the process item. */
export function nextRunnerAction(input: RunnerInput): RunnerAction {
    const conditions = input.conditions ?? {};
    const now = input.now ?? new Date();
    const bottom = input.levels[0];
    // Start: the run has no process — it gets the item's, at its first position. A process someone else set holds it.
    if (!bottom || !bottom.process) {
        const own = input.defs.get(input.process);
        if (!own) { return { kind: 'error', reason: `no process "${input.process}" under _ai/processes/` }; }
        // Its first position as the PROCESS view starts it: phases and steps whose `when:` fails are passed.
        return { kind: 'move', why: 'start', levels: [passExcluded(own, { ...EMPTY_PROCESS_STATE }, selectProcess(own), conditions)] };
    }
    if (input.queuedBy !== input.itemId) {
        const def = input.defs.get(bottom.process);
        return { kind: 'hold', hold: 'run-busy', text: `blocked by: run ${input.run ?? 'default'} follows ${bottom.process}${def ? ` (${positionText(def, input.levels[input.levels.length - 1])})` : ''}` };
    }
    const top = input.levels[input.levels.length - 1];
    const def = input.defs.get(top.process);
    if (!def) { return { kind: 'error', reason: `no process "${top.process}" under _ai/processes/` }; }
    const invalid = invalidPosition(def, top);
    if (invalid) { return { kind: 'error', reason: `${invalid}: the position ${positionKey(top)} does not exist` }; }
    const key = positionKey(top);
    const where = top.completed ? def.id : positionText(def, top);
    // The prompt sent here: its answer first.
    const sentHere = input.sent?.position === key ? input.sent : undefined;
    if (sentHere?.answer === 'failed') { return { kind: 'error', reason: `the prompt at ${where} failed: Resend re-sends it` }; }
    if (sentHere?.answer === 'pending') { return { kind: 'wait-answer', position: key }; }
    // The step's children before anything else.
    const open = (input.children ?? []).filter((c) => c.status !== 'sent');
    const waiting = open.find((c) => c.wait && c.wait.done < c.wait.names.length);
    if (waiting) { return { kind: 'hold', hold: 'wait', text: `⏸ wait for ${waiting.wait!.names.join(', ')} (${waiting.wait!.done} of ${waiting.wait!.names.length})` }; }
    if (open.length) { return { kind: 'wait-children', ids: open.map((c) => c.id) }; }
    // The between-prompts slot: messages, then an item placed next.
    const slot = [
        ...(input.slot?.messages ?? []).map((id) => ({ id, why: 'message' as const })),
        ...(input.slot?.next ?? []).map((id) => ({ id, why: 'next' as const })),
    ];
    if (slot.length) { return { kind: 'slot', entries: slot }; }
    // Holds the caller knows of.
    if (input.holds?.todo) { return { kind: 'hold', hold: input.holds.todo.kind, text: input.holds.todo.text }; }
    if (input.holds?.lease) { return { kind: 'hold', hold: 'lease-wait', text: `waiting for leases: ${input.holds.lease}` }; }
    if (input.holds?.phase) { return { kind: 'hold', hold: 'phase-hold', text: input.holds.phase }; }
    // A finished level: a nested level ends (its parent goes on), the bottom one finishes the item.
    if (top.completed) {
        if (input.levels.length === 1) { return { kind: 'finished' }; }
        const ended = endNestedLevel(input.levels, input.defs, 'finished', now);
        if ('error' in ended) { return { kind: 'error', reason: ended.error }; }
        return { kind: 'move', why: `${top.process} finished`, levels: ended.levels, ended: ended.ended };
    }
    // A loop step: its next member as a nested level, or past it when every member is done.
    // A nested level ended with the follow-up `ask`: the user picks Go on / Run the step again.
    if (top.nestedEnded) { return { kind: 'ask-user', what: 'decision', position: key }; }
    const loop = top.decision ? undefined : loopAt(def, top);
    if (loop) {
        if (!input.loop) { return { kind: 'error', reason: `the loop at ${where} has no walk order to run` }; }
        const next = nextLoopMember(loop, input.loop.order, input.loop.progress, input.loop.isEmptyGroup, input.loop.deferred);
        if (next.kind === 'member') {
            const inner = input.defs.get(loop.process);
            if (!inner) { return { kind: 'error', reason: `the loop at ${where} runs "${loop.process}", which does not exist` }; }
            const inputs: Record<string, string> = { [loop.over === 'groups' ? 'group' : 'todo']: next.member.ref, ...(next.pseudoGroup ? { pseudo: 'true' } : {}) };
            const { decision: _d, nestedEnded: _e, ...here } = top;
            return {
                kind: 'move', why: `the loop at ${where} starts ${next.member.ref}`,
                // `run-again`: when the member's level ends the loop step runs again and picks the next member.
                levels: pushNestedLevel(replaceTop(input.levels, here), inner, 'subprocess', 'run-again', now, inputs),
                member: { member: next.member, pseudoGroup: next.pseudoGroup, progress: loopStarted(input.loop.progress, next.member) },
                ...(next.notes.length ? { notes: next.notes } : {}),
            };
        }
        if (next.kind === 'hold') { return { kind: 'hold', hold: next.reason === 'phase' ? 'phase-hold' : next.reason, text: next.text, ...(next.notes.length ? { notes: next.notes } : {}) }; }
        if (next.kind === 'needs-attention') { return { kind: 'hold', hold: 'needs-attention', text: next.text, ...(next.notes.length ? { notes: next.notes } : {}) }; }
        const { decision: _d, nestedEnded: _e, ...here } = top;
        const past = proceedFrom(def, here, conditions);
        if (!past) { return { kind: 'error', reason: `no way on past the loop at ${where}` }; }
        return { kind: 'move', why: `the loop at ${where} is done`, levels: replaceTop(input.levels, past), move: 'proceed', ...(next.notes.length ? { notes: next.notes } : {}) };
    }
    // At a decision point.
    if (top.decision) {
        const phase = findPhase(def, top.phase);
        const atGate = !!phase?.gate && phase.gate.id === top.step;
        const decisionStep = decisionStepAt(def, { ...top, decision: undefined });
        if (atGate) {
            if (deciderOf(phase!.gate) === 'user') { return { kind: 'ask-user', what: 'gate', position: key }; }
            return input.judge === 'finished' ? { kind: 'ask-user', what: 'gate', position: key } : { kind: 'judge', position: key, decision: 'gate' };
        }
        if (decisionStep) {
            if (decisionStep.mode === 'user' && deciderOf(decisionStep.spec) === 'agent' && input.judge !== 'finished') { return { kind: 'judge', position: key, decision: 'decision' }; }
            return { kind: 'ask-user', what: 'decision', position: key };
        }
        // The end of a level (a repeatable step or phase, a finished subprocess): the item goes on.
        // `proceed` at a decision point opens the decision itself: the ways on are finishing the process or the step.
        const moves = availableMoves(def, top, conditions);
        // A repeat still possible (below its cap, 07_cex4): repeat or go on is the deputy's, the user's when it did not decide.
        if (moves.some((m) => m.kind === 'repeat')) {
            return input.judge === 'finished' ? { kind: 'ask-user', what: 'decision', position: key } : { kind: 'judge', position: key, decision: 'repeat' };
        }
        const on = moves.find((m) => m.kind === 'finish-process') ?? moves.find((m) => m.kind === 'finish');
        if (!on) { return { kind: 'ask-user', what: 'decision', position: key }; }
        return { kind: 'move', why: `${on.label} at ${where}`, levels: replaceTop(input.levels, on.target), move: on.kind };
    }
    // The step has run: its prompt answered and its children done. Subprocesses it suggested: the deputy chooses (07_cex4).
    if (sentHere?.answer === 'answered' && input.suggestions?.length) {
        return input.judge === 'finished' ? { kind: 'ask-user', what: 'subprocess', position: key } : { kind: 'judge', position: key, decision: 'subprocess' };
    }
    if (sentHere?.answer === 'answered') {
        const next = proceedFrom(def, top, conditions);
        if (!next) { return { kind: 'error', reason: `no way on from ${where}` }; }
        return { kind: 'move', why: `${where} done`, levels: replaceTop(input.levels, next), move: 'proceed' };
    }
    // Before the step: the user's step asks; a decision step decides through proceed (auto, user) or runs its prompt (judge).
    if (userActionAt(def, top)) { return { kind: 'ask-user', what: 'user-step', position: key }; }
    const decision = decisionStepAt(def, top);
    const step = findStep(findPhase(def, top.phase), top.step) as { goto?: string } | undefined;
    if ((decision && decision.mode !== 'judge') || step?.goto) {
        const next = proceedFrom(def, top, conditions);
        if (!next) { return { kind: 'error', reason: `no way on from ${where}` }; }
        return { kind: 'move', why: `${decision ? `the decision step ${where} (${decision.mode})` : `the goto step ${where}`}`, levels: replaceTop(input.levels, next), move: 'proceed' };
    }
    const prompt = positionPrompts(def, top);
    if (!prompt) {
        // Nothing to send here: the position passes as done.
        const next = proceedFrom(def, top, conditions);
        if (!next) { return { kind: 'error', reason: `no way on from ${where}` }; }
        return { kind: 'move', why: `${where} has no prompt`, levels: replaceTop(input.levels, next), move: 'proceed' };
    }
    const own = effectiveSession(def, top, input.run);
    const session = input.reviewTodo
        ? { name: 'review', own: 'review' as const }
        : own ? { name: own.name, own: 'position' as const } : { name: input.session, own: 'item' as const };
    return { kind: 'send', prompt, position: key, session };
}
