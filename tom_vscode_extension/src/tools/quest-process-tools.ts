/**
 * Process tools — the process a quest follows and where it is in it.
 *
 * A process (`_ai/processes/<id>/<id>.process.yaml` + `<id>.md`) has phases
 * of steps (some grouping sub-steps); a phase may end with a quality-gate
 * step and optionally a post-gate step whose todos are done before the next
 * phase starts. The active quest's position — process, phase, step, sub-step
 * and their iterations — is kept in its quest folder and shown to the model in
 * the system prompt (`${process-context}`). These tools list and read the
 * definitions and read and move that position.
 *
 * A quest may hold several runs, each a position of its own
 * (src/utils/processRuns.ts): the run tools list, create, select and delete
 * them, and `run` on tomAi_getProcessState / tomAi_setProcessState reads or
 * moves one without selecting it.
 *
 * (Not to be confused with `process-tools.ts`, which spawns OS processes.)
 */

import * as fs from 'fs';

import { layoutWorkspaceFolder } from '../utils/workspaceLayout';
import { SharedToolDefinition } from './shared-tool-registry';
import type { ProcessStateStore } from '../managers/processStateStore';
import type { ProcessEntry } from '../utils/processRepository';
import type { TodoProcessScope } from '../utils/processMoveMarker';
import {
    categoriesOf,
    deciderOf,
    defaultProcessOfCategory,
    phaseSteps,
    processTypeOf,
    revisioningModesOf,
    type ProcessGate,
    type ProcessChange,
    type ProcessChangeResult,
    type ProcessDefinition,
    type ProcessState,
    type ProcessStep,
} from '../utils/processDefinition';
import type { ChangeSource } from '../managers/chatVariablesStore';
import { unescapePlaceholders } from '../utils/placeholderEscape';
import { createLane, type CreateLaneInput, type LaneCreationPorts } from '../services/laneCreation';
import { DEFAULT_RUN_NO_PROCESS, defaultRunRefusesProcess, normalizeRun } from '../utils/processRuns';
import { getCurrentToolContext } from '../services/tool-execution-context';
import {
    getTodoProcessState, isFailure, liveTodoProcessModeDeps, resetTodoProcess, resolveTodoProcess, setTodoProcessState, viewKey,
    type TodoModeInput, type TodoProcessModeDeps, type TodoProcessView,
} from './todoProcessMode';
import { documentLinks, documentLookup, positionDocuments, type DocumentLink } from '../utils/processDocuments';

/** What the tools need from the process store; faked in tests. */
export interface ProcessToolDeps {
    list(): ProcessEntry[];
    activeQuest(): string;
    state(): ProcessState;
    currentRole(): string;
    contextBlock(): string;
    apply(change: ProcessChange): ProcessChangeResult;
    /** Remove the quest's open process-move markers (a state set by hand ends the running step); answers how many. */
    dropProcessMoveMarkers(): number;
    /** The quest's process stack, bottom first (`tomAi_getProcessState {level}`); unset: the one level. */
    levels?(): ProcessState[];
    /** The context block of the level at an index (0 the bottom). */
    levelContextBlock?(index: number): string;
    /** Do `fn` on run `run` instead of the window's (an unknown run is refused). */
    withRun?<T extends object>(run: string | undefined, fn: () => T): T | { ok: false; error: string };
    /** Do `fn` on a todo's process (the store on that todo's entry); unknown: refused. */
    withTodoProcess?<T extends object>(key: { quest: string; todoId: string; process: string; owner?: string }, fn: () => T): T | { ok: false; error: string };
    /** The window's run. */
    currentRun?(): string;
    /** The quest's lanes, the last moved first (the todo process each shows). */
    runs?(): Array<{ run: string; changed: string | null; process: string; position: string; levels: number; current: boolean; subject?: string; todoId?: string }>;
    /** The quest's todo processes (with prompts), each with its lane and position. */
    todoProcesses?(): Array<{ todoId: string; process: string; owner?: string; run: string; position: string; completed: boolean }>;
    /** A lane's queue counts, sessions and role. */
    laneDetails?(run: string): LaneDetails;
    selectRun?(run: string): ProcessChangeResult;
    /** What a run works on: its `process-subject` chat variable (vscimpb118), undefined when unset. */
    subjectOf?(run: string): string | undefined;
    deleteRuns?(runs: string[]): { ok: true; deleted: string[] } | { ok: false; error: string };
    /** Remove the open process-move markers of run `run` (default: the window's). */
    dropRunMarkers?(run: string | undefined): number;
    /** The sessions runs use (`<session>@<run>`). */
    runSessions?(runs: string[]): string[];
    /** Delete those sessions with their storage; answers their names. */
    deleteRunSessions?(runs: string[]): string[];
    /**
     * The agent judged the running phase's or step's `when:` not to hold:
     * recorded, and left out when the step's Proceed run ends (at once when
     * none runs).
     */
    leaveOut?(reason: string): ProcessChangeResult;
    /**
     * The agent's choice at a decision step (vscimpb95): the target named by
     * its label or `to`; taken when the step's Proceed run ends (at once when
     * none runs).
     */
    decide?(choice: string, reason: string): ProcessChangeResult;
    /** The documents a level's position puts in front of the user (its `documents:`, resolved; vscimpb64). */
    documents?(state: ProcessState): DocumentLink[];
}

/**
 * The todo process a call works on (tools/todoProcessMode.ts): its view, or the refusal to answer. Without the todo
 * deps (a fake store in a test) the deps' own process, and `run` refused all the same.
 */
export function targetOf(todoDeps: TodoProcessModeDeps | undefined, input: TodoModeInput): { view?: TodoProcessView } | { refused: string } {
    if (!todoDeps) {
        if (input.run !== undefined && String(input.run).trim() !== '') {
            return { refused: JSON.stringify({ ok: false, code: 'runIsLane', error: '`run` names a lane, not a process: a process runs on a todo — name it with `todoId`' }, null, 2) };
        }
        return {};
    }
    const view = resolveTodoProcess(todoDeps, input);
    return isFailure(view) ? { refused: JSON.stringify(view, null, 2) } : { view };
}

/** `fn` on the view's todo process (the store on that todo); without a view, on the deps' own process. */
function onTodo<T extends object>(deps: ProcessToolDeps, view: TodoProcessView | undefined, fn: () => T): T | { ok: false; error: string } {
    return view && deps.withTodoProcess ? deps.withTodoProcess(viewKey(view), fn) : fn();
}

/** What an answer names of the todo process it is about. */
function todoFields(view: TodoProcessView | undefined): Record<string, unknown> {
    return view ? { todo: view.todo, process: view.process, ...(view.owner ? { owner: view.owner } : {}) } : {};
}

/**
 * A `level` argument as an index into `levels`: 0 the bottom (the quest's own
 * process), 1 the level above it, …; -1 the top (the running level, the
 * default), -2 the one below it, ….
 */
export function resolveLevelIndex(count: number, level: number | undefined): number | { error: string } {
    const n = level ?? -1;
    if (!Number.isInteger(n)) { return { error: '`level` is a whole number: 0 the bottom, -1 the top' }; }
    const index = n < 0 ? count + n : n;
    if (index < 0 || index >= count) { return { error: `no level ${n}: the stack has ${count} level(s) (0 … ${count - 1}, or -1 … -${count})` }; }
    return index;
}

/** A definition's outline: ids, names, kinds, roles, repeat flags — no descriptions. */
export function outlineDefinition(def: ProcessDefinition): unknown {
    return {
        id: def.id,
        name: def.name,
        summary: def.summary,
        ...categoryFields(def),
        phases: def.phases.map((p) => ({
            id: p.id,
            name: p.name,
            repeatable: p.repeatable === true,
            ...(p.maxIterations ? { maxIterations: p.maxIterations } : {}),
            ...(p.optional ? { optional: true } : {}),
            ...(p.when ? { when: p.when } : {}),
            steps: phaseSteps(p).map((e) => ({
                id: e.step.id,
                kind: e.kind,
                name: e.step.name,
                role: e.step.role,
                repeatable: e.step.repeatable === true,
                ...(e.step.maxIterations ? { maxIterations: e.step.maxIterations } : {}),
                ...((e.step as ProcessStep).optional ? { optional: true } : {}),
                ...((e.step as ProcessStep).when ? { when: (e.step as ProcessStep).when } : {}),
                ...(e.kind === 'gate' ? { decidedBy: deciderOf(e.step as ProcessGate) } : {}),
                ...(e.step.substeps?.length ? {
                    substeps: e.step.substeps.map((s) => ({ id: s.id, name: s.name, role: s.role, repeatable: s.repeatable === true })),
                } : {}),
            })),
        })),
    };
}

/** What a process is for: its categories (`[other]` without them), its type (its input kind, `prompt` without one), its group and revisioning modes. */
// eslint-disable-next-line @typescript-eslint/naming-convention -- the YAML key
export function categoryFields(def: ProcessDefinition): { categories: string[]; processType: string; group?: string; revisioning_mode?: string[] } {
    const modes = revisioningModesOf(def);
    return {
        categories: categoriesOf(def), processType: processTypeOf(def),
        ...(def.group ? { group: def.group } : {}),
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the YAML key
        ...(modes.length ? { revisioning_mode: modes } : {}),
    };
}

// ===========================================================================
// tomAi_listProcesses
// ===========================================================================

export interface ListProcessesInput {
    /** Only the processes of this category (a process without `categories` is `other`). */
    category?: string;
    /** Only the processes of this group. */
    group?: string;
}

export async function listProcessesImpl(deps: ProcessToolDeps, input: ListProcessesInput = {}): Promise<string> {
    const state = deps.state();
    const filtered = !!(input.category || input.group);
    const entries = deps.list().filter((e) => {
        if (!filtered) { return true; }
        if (!e.definition) { return false; }
        if (input.category && !categoriesOf(e.definition).includes(input.category)) { return false; }
        return !input.group || e.definition.group === input.group;
    });
    const valid = deps.list().filter((e) => !!e.definition).map((e) => e.definition!);
    return JSON.stringify({
        ok: true,
        quest: deps.activeQuest(),
        currentProcess: state.process,
        // A category's default process: the one whose id is the category's name.
        ...(input.category ? { category: input.category, defaultProcess: defaultProcessOfCategory(input.category, valid)?.id ?? null } : {}),
        ...(input.group ? { group: input.group } : {}),
        processes: entries.map((e) => ({
            ...(e.kind === 'flow'
                ? { id: e.id, kind: 'flow', valid: !e.flowErrors.length }
                : e.definition
                    ? { ...(outlineDefinition(e.definition) as object), kind: 'process', valid: true }
                    : { id: e.id, kind: 'process', valid: false, errors: e.errors.map((x) => `${x.path}: ${x.message}`) }),
            ...flowSummary(e),
        })),
    }, null, 2);
}

/** A process's flow facet in a listing: its statuses (`end` marked) and start; or the facet's errors. */
function flowSummary(e: ProcessEntry): Record<string, unknown> {
    if (e.facet) { return { flow: { start: e.facet.start, statuses: e.facet.statuses.map((s) => (s.end ? `${s.id} (end)` : s.id)) } }; }
    return e.flowErrors.length ? { flowErrors: e.flowErrors.map((x) => `${x.path}: ${x.message}`) } : {};
}

/** The facet's text, '' when the folder has none. */
function flowText(e: ProcessEntry): string {
    try { return fs.readFileSync(e.flowPath, 'utf8'); } catch { return ''; }
}

export const LIST_PROCESSES_TOOL: SharedToolDefinition<ListProcessesInput> = {
    name: 'tomAi_listProcesses',
    displayName: 'List Processes',
    description:
        'List the processes defined under `_ai/processes/` — each `{id, name, summary, categories, processType, ' +
        'group?, revisioning_mode?, valid, phases: [{id, name, repeatable, steps: [{id, kind, name, role, repeatable, ' +
        'decidedBy?, substeps?}]}]}`: `categories` what it is for (`[other]` when unset), `processType` its `input` ' +
        'kind (release-todo, group, todo, prompt — the default — or issue); a step\'s `kind` is `step`, `gate` (the optional quality gate ending a ' +
        'phase, with `decidedBy` user | agent) or `post-gate` (after a passed gate). `category` / `group` filter; ' +
        'with `category` also `defaultProcess` (the process whose id is the category). An invalid definition ' +
        'is listed with its `errors` (not when filtering). Each has its `kind`: `process` (prompts) or `flow` (a state-only process, a ' +
        'flow facet `<id>.flow.yaml` alone, listed unfiltered only); a facet adds `flow: {start, statuses}`. Also the active `quest` and its `currentProcess`. ' +
        'Read one with `tomAi_getProcess`.',
    tags: ['process', 'quest', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            category: { type: 'string', description: 'Only processes of this category (todo-execution, user-process, other, ...).' },
            group: { type: 'string', description: 'Only processes of this group.' },
        },
    },
    execute: async (input) => listProcessesImpl(liveDeps(), input),
};

// ===========================================================================
// tomAi_getProcess
// ===========================================================================

export interface GetProcessInput { id?: string }

export async function getProcessImpl(deps: ProcessToolDeps, input: GetProcessInput): Promise<string> {
    const id = input.id || deps.state().process;
    if (!id) { return JSON.stringify({ ok: false, error: 'no `id` given and the quest has no process' }); }
    const entry = deps.list().find((e) => e.id === id);
    if (!entry) { return JSON.stringify({ ok: false, error: `no process "${id}"`, known: deps.list().map((e) => e.id) }); }
    return JSON.stringify({
        ok: true,
        id,
        kind: entry.kind,
        valid: entry.kind === 'flow' ? !entry.flowErrors.length : !!entry.definition && !entry.flowErrors.length,
        errors: entry.errors.map((x) => `${x.path}: ${x.message}`),
        ...(entry.definition ? categoryFields(entry.definition) : {}),
        description: entry.description,
        definition: entry.definition ?? null,
        // The flow facet (a state-only process is nothing else): parsed, as text, and its problems.
        facet: entry.facet ?? null,
        flowYaml: flowText(entry) || null,
        ...(entry.flowErrors.length ? { flowErrors: entry.flowErrors.map((x) => `${x.path}: ${x.message}`) } : {}),
        files: { ...(entry.kind === 'flow' ? {} : { yaml: entry.yamlPath }), description: entry.mdPath, ...(fs.existsSync(entry.flowPath) ? { flow: entry.flowPath } : {}) },
    }, null, 2);
}

export const GET_PROCESS_TOOL: SharedToolDefinition<GetProcessInput> = {
    name: 'tomAi_getProcess',
    displayName: 'Get Process',
    description:
        'Read one process in full: its `categories` (`[other]` when unset), `processType` (from `input`) and ' +
        '`group`; its definition (phases, steps, the optional gate with `decidedBy`, post-gate with its `todos` and ' +
        '`todoPrefix`, sub-steps, roles, repeatable / maxIterations, every `description`), its Markdown ' +
        'description (`_ai/processes/<id>/<id>.md`), its `kind` (`process`, or `flow` for a state-only process), its flow facet ' +
        '(`facet` parsed, `flowYaml` the text, `flowErrors`) and the file paths. `id` defaults to the active ' +
        'quest\'s process. The definitions are edited by the user in the process editor.',
    tags: ['process', 'quest', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: { id: { type: 'string', description: 'Process id. Default: the quest\'s current process.' } },
    },
    execute: async (input) => getProcessImpl(liveDeps(), input),
};

// ===========================================================================
// tomAi_getProcessState
// ===========================================================================

export async function getProcessStateImpl(deps: ProcessToolDeps, input: { level?: number } & TodoModeInput = {}, todoDeps?: TodoProcessModeDeps): Promise<string> {
    const target = targetOf(todoDeps, input);
    if ('refused' in target) { return target.refused; }
    const view = target.view;
    // A todo's process driven by a process item (04_cex4): its levels, the item and its hold.
    if (view?.queuedBy) { return JSON.stringify(getTodoProcessState(todoDeps!, view, input.level), null, 2); }
    const answer = onTodo(deps, view, () => {
        const levels = deps.levels?.() ?? [deps.state()];
        const index = resolveLevelIndex(levels.length, input.level);
        if (typeof index !== 'number') { return { ok: false, error: index.error }; }
        const top = index === levels.length - 1;
        const level = top ? deps.state() : levels[index];
        const documents = (deps.documents?.(level) ?? []).map((d) => ({
            label: d.label, path: d.path, exists: d.exists, opensIn: d.opener, ...(d.unresolved.length ? { unresolved: d.unresolved } : {}),
            // A file of a group (`paths`, `fromVariable`): the entry's label; `empty`: the group has no file yet (vscimpb163).
            ...(d.group !== undefined ? { group: d.group } : {}), ...(d.empty ? { empty: true } : {}),
        }));
        return {
            ok: true,
            quest: view?.quest ?? deps.activeQuest(),
            ...todoFields(view),
            ...(deps.currentRun ? { run: deps.currentRun() } : {}),
            level: index,
            levels: levels.length,
            state: level,
            // The documents the position puts in front of the user (a review step's `documents:`, resolved).
            ...(documents.length ? { documents } : {}),
            ...(top ? { role: deps.currentRole() } : { waiting: 'this level waits at its step for the level above it' }),
            // What the system prompt shows: a literal `$${…}` in a description reads as `${…}`.
            context: unescapePlaceholders(top ? deps.contextBlock() : deps.levelContextBlock?.(index) ?? ''),
        };
    });
    return JSON.stringify(answer, null, 2);
}

/** The todo a process tool works on (02b_rcy1c): every process runs on a todo. */
export const TODO_PROCESS_PARAMS = {
    questId: { type: 'string', description: 'The quest of the todo. Default: the window\'s.' },
    todoId: { type: 'string', description: 'The todo whose process is read or moved (an id of the quest, or `<quest>/<id>`). Default inside a queue item: the item\'s todo (a process item\'s, or the one a Proceed\'s prompt runs for); outside one, the quest\'s only todo with a process in progress (else refused `todoRequired`, naming the candidates).' },
    process: { type: 'string', description: 'With `todoId`: the process, when the todo carries several.' },
};
/** A `run` argument is refused: a run is a lane. */
const RUN_IS_LANE = ' `run` is refused (`runIsLane`, naming the todos in that lane): a run is a lane, its todos\' processes are named by `todoId`.';
const TODO_MODE_NOTE = ' The todo: `todoId` (and `process`), default the calling queue item\'s todo, else the quest\'s only todo with a process in progress (`todoRequired` else). A process a process item drives is moved only from its prompts (doc/llm_tools.md § 10).' + RUN_IS_LANE;

export const GET_PROCESS_STATE_TOOL: SharedToolDefinition<{ level?: number } & TodoModeInput> = {
    name: 'tomAi_getProcessState',
    displayName: 'Get Process State',
    description:
        'Where a todo\'s process is (its `processes` entry): `todo`, `process`, `run` (its lane), `state` `{process, phase, ' +
        'phaseIteration, step, stepIteration, substep, substepIteration, completed}`, the `role` the current step names, and ' +
        '`context` — the block the system prompt carries. A position with `documents:` (a review step) adds `documents` ' +
        '(`{label, path, exists, opensIn}`, resolved from the chat variables; `unresolved`, `group`, `empty`). `level` reads ' +
        'another level of the process stack (0 the bottom, -1 the running level and the default). A process a process item ' +
        'drives answers `queuedBy` and the `item`.' + TODO_MODE_NOTE,
    tags: ['process', 'quest', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: { type: 'object', properties: { level: { type: 'number', description: 'Level of the process stack: 0 the bottom, -1 the top (default), -2 the one below it.' }, ...TODO_PROCESS_PARAMS } },
    execute: async (input) => getProcessStateImpl(liveDeps(), input ?? {}, liveTodoProcessModeDeps()),
};

// ===========================================================================
// tomAi_setProcessState
// ===========================================================================

export async function setProcessStateImpl(deps: ProcessToolDeps, input: ProcessChange & { leaveOut?: string; decide?: string; reason?: string } & TodoModeInput, todoDeps?: TodoProcessModeDeps): Promise<string> {
    // `process` names the todo's process with `todoId`; without it, it keeps its meaning (switching the process).
    const { todoId, questId, run: runArg, ...rest } = input;
    const target = targetOf(todoDeps, { questId, todoId, ...(todoId ? { process: input.process } : {}), run: runArg });
    if ('refused' in target) { return target.refused; }
    const view = target.view;
    const { process: named, ...withoutProcess } = rest;
    const changeInput = todoId ? withoutProcess : rest;
    // A todo's process driven by a process item (04_cex4): moved only from a prompt of that item or of its step's items.
    if (view?.queuedBy) {
        const { reason: _why, ...move } = changeInput as typeof rest;
        return JSON.stringify(setTodoProcessState(todoDeps!, view, { ...move, ...(!todoId && named !== undefined ? { process: named } : {}) }), null, 2);
    }
    const { leaveOut, decide, reason, ...change } = changeInput as typeof rest;
    if (decide !== undefined) {
        if (Object.keys(change).length || leaveOut !== undefined) { return JSON.stringify({ ok: false, error: '`decide` goes alone (with `reason`): it chooses the target of the running decision step, and moves nothing else' }); }
        if (typeof decide !== 'string' || decide.trim() === '') { return JSON.stringify({ ok: false, error: '`decide` names a target of the decision step: its label or its `to`' }); }
        if (!deps.decide) { return JSON.stringify({ ok: false, error: 'deciding is not available here' }); }
        const answer = onTodo(deps, view, () => {
            const result = deps.decide!(decide, typeof reason === 'string' ? reason : '');
            if (!result.ok) { return result; }
            const jump = result.state.jumps?.[result.state.jumps.length - 1];
            return { ok: true, ...todoFields(view), state: result.state, ...(result.state.decide ? { decided: 'recorded: the process jumps when this step\'s run ends' } : { jumped: jump ?? null }) };
        });
        return JSON.stringify(answer, null, 2);
    }
    if (reason !== undefined) { return JSON.stringify({ ok: false, error: '`reason` goes with `decide`' }); }
    if (leaveOut !== undefined) {
        if (Object.keys(change).length) { return JSON.stringify({ ok: false, error: '`leaveOut` goes alone: it records that the running phase or step is left out, and moves nothing else' }); }
        if (typeof leaveOut !== 'string') { return JSON.stringify({ ok: false, error: '`leaveOut` is the reason, as text' }); }
        if (!deps.leaveOut) { return JSON.stringify({ ok: false, error: 'leaving out is not available here' }); }
        const answer = onTodo(deps, view, () => {
            const result = deps.leaveOut!(leaveOut);
            if (!result.ok) { return result; }
            return { ok: true, ...todoFields(view), state: result.state, leftOut: result.state.leaveOut ?? 'done' };
        });
        return JSON.stringify(answer, null, 2);
    }
    // The `default` lane runs no process: a process is started in a lane of its own (tomAi_startProcess {run}).
    const lane = view?.run ?? deps.currentRun?.();
    if (typeof change.process === 'string' && lane !== undefined && defaultRunRefusesProcess(lane, change.process)) {
        return JSON.stringify({ ok: false, error: `${DEFAULT_RUN_NO_PROCESS} (tomAi_startProcess {todoId, process, run})` });
    }
    const answer = onTodo(deps, view, () => {
        const roleBefore = deps.currentRole();
        const result = deps.apply(change);
        if (!result.ok) { return result; }
        // The state is set by hand now: a step still running from a Proceed no longer moves it.
        // Only outputs set (the subprocess's agent recording its result) moves nothing: the step runs on.
        const onlyOutputs = Object.keys(change).every((k) => k === 'outputs');
        const markersRemoved = onlyOutputs ? 0 : (deps.dropRunMarkers ? deps.dropRunMarkers(undefined) : deps.dropProcessMoveMarkers());
        const role = deps.currentRole();
        return {
            ok: true, ...todoFields(view), ...(view ? { run: view.run } : {}), state: result.state, role, roleChanged: role !== roleBefore && role !== '',
            ...(markersRemoved > 0 ? { processMoveMarkersRemoved: markersRemoved } : {}),
        };
    });
    return JSON.stringify(answer, null, 2);
}

export const SET_PROCESS_STATE_TOOL: SharedToolDefinition<ProcessChange & { leaveOut?: string; decide?: string; reason?: string } & TodoModeInput> = {
    name: 'tomAi_setProcessState',
    displayName: 'Set Process State',
    description:
        'Move a todo\'s process — the running (top) level of its stack: `phase`, `step`, `substep` (each starting at its first child), the iterations (repeatable levels only), `completed: true`; `process` switches it ("" clears it; with `todoId` it names the todo\'s process instead). A refusal changes nothing. In a subprocess, `outputs` sets its declared outputs. Answers `{todo, process, run, state, role, roleChanged}`; the todo\'s open process-move marker goes. `leaveOut` (alone; the reason): the running phase or step whose `when:` you judge false is left out. `decide` (with `reason`, alone): a decision step\'s target (label or `to`). Both wait for a running Proceed. Start a process with tomAi_startProcess. Details: doc/llm_tools.md § 10.' + TODO_MODE_NOTE,
    tags: ['process', 'quest', 'tom-ai-chat'],
    readOnly: false,
    // Like tomAi_writeChatVariable: state, not content, and visible live in
    // the PROCESS view — an approval prompt per move would only get in the way.
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        properties: {
            process: { type: 'string', description: 'Without `todoId`: the process to switch to; "" clears it. With `todoId`: the todo\'s process, when it carries several.' },
            phase: { type: 'string', description: 'Phase id.' },
            step: { type: 'string', description: 'Step id of the phase (including its gate / post-gate step).' },
            substep: { type: 'string', description: 'Sub-step id of the step.' },
            phaseIteration: { type: 'number', description: 'Iteration of the phase (≥ 1).' },
            stepIteration: { type: 'number', description: 'Iteration of the step (≥ 1).' },
            substepIteration: { type: 'number', description: 'Iteration of the sub-step (≥ 1).' },
            completed: { type: 'boolean', description: 'true: the process is finished (its last step done).' },
            outputs: { type: 'object', additionalProperties: { type: 'string' }, description: 'Outputs of the running subprocess or branch, by declared name (merged with those set before).' },
            leaveOut: { type: 'string', description: 'Why the running phase or step is left out: its `when:` condition, judged by you, does not hold. Goes alone.' },
            decide: { type: 'string', description: 'At a decision step: the target you choose, by its label or its `to`. Goes alone (with `reason`).' },
            reason: { type: 'string', description: 'With `decide`: why that target.' },
            questId: TODO_PROCESS_PARAMS.questId,
            todoId: TODO_PROCESS_PARAMS.todoId,
        },
    },
    // The change source (which transport called) is read when the tool runs, as the chat-variable tools do.
    execute: async (input) => setProcessStateImpl(liveDeps(getCurrentToolContext()?.source ?? 'anthropic'), input, liveTodoProcessModeDeps()),
};

// ===========================================================================
// Live wiring
// ===========================================================================

function liveDeps(source: ChangeSource = 'anthropic'): ProcessToolDeps {
    const store = (): ProcessStateStore => {
        // Required lazily: the store needs `vscode`, and the impls above are tested without it.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const s = require('../managers/processStateStore.js').ProcessStateStore.instance as ProcessStateStore | undefined;
        if (!s) { throw new Error('the process store is not initialised'); }
        return s;
    };
    return {
        list: () => store().list(),
        activeQuest: () => store().activeQuest,
        state: () => store().state,
        currentRole: () => store().currentRole(),
        contextBlock: () => store().contextBlock(),
        apply: (change) => store().apply(change, source),
        levels: () => store().levels,
        levelContextBlock: (index) => store().levelContextBlock(index),
        dropProcessMoveMarkers: () => dropMarkers(store().currentRun),
        dropRunMarkers: (run) => dropMarkers(run || store().currentRun),
        withRun: (run, fn) => store().withRun(run, fn),
        withTodoProcess: (key, fn) => store().withTodoProcess(key, fn),
        currentRun: () => store().currentRun,
        runs: () => store().runs(),
        todoProcesses: () => store().todoProcesses().map((t) => ({ todoId: t.todoId, process: t.process, ...(t.owner ? { owner: t.owner } : {}), run: t.run, position: t.position, completed: t.levels[0]?.completed === true })),
        laneDetails: (run) => {
            const queue: LaneDetails['queue'] = { staged: 0, pending: 0, sending: 0, error: 0, sent: 0 };
            let role = '';
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                const q = (require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance;
                for (const i of q.items) {
                    if (normalizeRun(i.run) !== run) { continue; }
                    if (i.status === 'staged' || i.status === 'pending' || i.status === 'sending' || i.status === 'error' || i.status === 'sent') { queue[i.status]++; }
                }
                role = q.runQueueSettings(run).defaultRole ?? '';
            } catch { /* no queue: counts stay 0 */ }
            return { queue, sessions: store().runSessions([run]), role };
        },
        selectRun: (run) => store().selectRun(run),
        subjectOf: (run) => store().subjectOf(run),
        deleteRuns: (runs) => store().deleteRuns(runs),
        runSessions: (runs) => store().runSessions(runs),
        deleteRunSessions: (runs) => store().deleteRunSessions(runs),
        documents: (state) => {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const fs = require('fs') as typeof import('fs');
            const root = layoutWorkspaceFolder();
            if (!root) { return []; }
            let values: Record<string, string> = {};
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                values = (require('../managers/chatVariablesStore.js') as typeof import('../managers/chatVariablesStore')).ChatVariablesStore.instance.toTemplateValues();
            } catch { /* not initialised: nothing resolves */ }
            const def = store().entry(state.process)?.definition ?? null;
            return documentLinks(positionDocuments(def, state), documentLookup(values, state), root, (abs) => fs.existsSync(abs));
        },
        leaveOut: (reason) => {
            // Inside a Proceed run of this quest the move waits for the run's marker.
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const run = (require('../services/processRunContext.js') as typeof import('../services/processRunContext')).currentProcessRun();
            return store().leaveOut(reason, !!run?.proceedId && run.quest === store().activeQuest, source);
        },
        decide: (choice, reason) => {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const run = (require('../services/processRunContext.js') as typeof import('../services/processRunContext')).currentProcessRun();
            return store().decide(choice, reason, !!run?.proceedId && run.quest === store().activeQuest, source);
        },
    };
    function dropMarkers(run: string): number {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const queue = require('../managers/promptQueueManager.js').PromptQueueManager as { instance?: { dropProcessMoveMarkers(q: string, why: string, run?: string, todo?: TodoProcessScope): number } };
        // The markers of the todo process the run shows, not another todo's in the same lane.
        const s = store();
        const scope = normalizeRun(run) === s.currentRun ? s.markerScope : (s.withRun(run, () => ({ scope: s.markerScope })) as { scope?: TodoProcessScope }).scope;
        try { return queue.instance?.dropProcessMoveMarkers(s.activeQuest, 'state set with tomAi_setProcessState', run, scope) ?? 0; } catch { return 0; }
    }
}

// ===========================================================================
// Lanes: tomAi_listProcessRuns, tomAi_createProcessRun, tomAi_deleteProcessRuns
// ===========================================================================

const RUNS_NOTE = ' A run is a lane — a queue, its settings, its sessions (`<session>@<run>`) and its role — with no state of its own: it is there while a queue setting, a session or a todo\'s process in progress names it. `default` is always there, never deleted, and runs no process.';

function needRuns(deps: ProcessToolDeps): string | null {
    return deps.runs && deps.currentRun ? null : JSON.stringify({ ok: false, error: 'runs are not available here' });
}

/** A lane's queue, sessions, role and todos (tomAi_listProcessRuns). */
export interface LaneDetails {
    queue: { staged: number; pending: number; sending: number; error: number; sent: number };
    sessions: string[];
    role: string;
}

export async function listProcessRunsImpl(deps: ProcessToolDeps): Promise<string> {
    const missing = needRuns(deps);
    if (missing) { return missing; }
    const todos = deps.todoProcesses?.() ?? [];
    const runs = deps.runs!().map((r) => ({
        run: r.run, current: r.current, changed: r.changed,
        ...(deps.laneDetails ? deps.laneDetails(r.run) : {}),
        ...(r.subject ? { subject: r.subject } : {}),
        // The todos whose processes run in the lane (in progress first), and the one the lane shows.
        todos: todos.filter((t) => t.run === r.run).map((t) => ({ todoId: t.todoId, process: t.process, ...(t.owner ? { owner: t.owner } : {}), position: t.position, completed: t.completed })),
        ...(r.todoId ? { shows: r.todoId } : {}),
    }));
    return JSON.stringify({ ok: true, quest: deps.activeQuest(), currentRun: deps.currentRun!(), runs }, null, 2);
}

export async function createProcessRunImpl(ports: LaneCreationPorts, input: CreateLaneInput): Promise<string> {
    // An agent's call: its todo work type is a proposal (services/laneCreation.ts); `rel-…` is the release start's only.
    return JSON.stringify(await createLane(ports, input ?? ({} as CreateLaneInput), { by: 'agent' }), null, 2);
}

export async function deleteProcessRunsImpl(deps: ProcessToolDeps, input: { runs: string[]; deleteSessions?: boolean }): Promise<string> {
    if (!deps.deleteRuns) { return JSON.stringify({ ok: false, error: 'runs are not available here' }); }
    if (!Array.isArray(input.runs) || input.runs.length === 0) { return JSON.stringify({ ok: false, error: '`runs` is required: the names of the runs to delete' }); }
    const runs = input.runs.map(String);
    const sessions = deps.runSessions?.(runs) ?? [];
    const result = deps.deleteRuns(runs);
    if (!result.ok) { return JSON.stringify(result, null, 2); }
    // The runs' own sessions (`<session>@<run>`) go only when asked.
    const sessionsDeleted = input.deleteSessions === true && sessions.length ? deps.deleteRunSessions?.(runs) ?? [] : [];
    return JSON.stringify({
        ...result, currentRun: deps.currentRun?.(),
        ...(sessionsDeleted.length ? { sessionsDeleted } : {}),
        ...(sessions.length && !sessionsDeleted.length ? { sessionsKept: sessions } : {}),
    }, null, 2);
}

export const LIST_PROCESS_RUNS_TOOL: SharedToolDefinition<Record<string, never>> = {
    name: 'tomAi_listProcessRuns',
    displayName: 'List Process Runs',
    description: 'The lanes of the active quest, the last moved first: each `{run, current, changed, queue: {staged, pending, sending, error, sent}, sessions, role, subject?, todos: [{todoId, process, owner?, position, completed}], shows?}` — `todos` the todos whose processes run in it, `shows` the one the lane shows in this window, `subject`: what the run works on, its `process-subject` chat variable (the shown process\'s) (`current`: the window\'s lane, also `currentRun`).' + RUNS_NOTE,
    tags: ['process', 'quest', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    execute: async () => listProcessRunsImpl(liveDeps()),
};

/** The lane's place among the agents (07_cex3): its home group and, confirmed by the user, its supervisor role there. */
type CreateLaneWithAgentInput = CreateLaneInput & { agentGroup?: string; agentRole?: 'collaborator' | 'supervisor'; agentRoleReason?: string };

export const CREATE_PROCESS_RUN_TOOL: SharedToolDefinition<CreateLaneWithAgentInput> = {
    name: 'tomAi_createProcessRun',
    displayName: 'Create Process Run',
    description: 'Create a lane: `run` its name (letters, digits, `_`, `-`), in this window\'s quest or `quest` (through its open window, else its inbox, created when its window starts: `delivered` window | inbox | local). A lane has no process, product or release (`laneOnly`: start a process on a todo with tomAi_startProcess; a release with tomAi_startRelease). `settings`: `workType` ({todo, queuedPrompt, chatPrompt}), `defaultRole`, `guidelines`, `defaultProfile`, `autoSend`; `session` for `default@<run>` ({basedOn — default `default@default` —, mode, profile}); `hidden`; `variables` (its custom chat variables). Checked in one go: refused a taken, standard or `rel-…` name, an unknown role, guideline choice or profile, a work-type process of the wrong category or mode. A `workType.todo` is a proposal: taken when it is the one fitting process, the quest\'s todo work type or a recorded choice, else the user picks (`declined`: nothing created). Selected here unless `select: false`. Answers `{ok, quest, run, created, delivered, settings, session, workTypeChosenBy}`.',
    tags: ['process', 'quest', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        properties: {
            run: { type: 'string', description: 'The new lane\'s name, e.g. a change id.' },
            quest: { type: 'string', description: 'Another quest. Default: this window\'s.' },
            select: { type: 'boolean', description: 'Work on it in this window from now on (this window\'s quest). Default true.' },
            settings: {
                type: 'object',
                description: 'The lane\'s queue settings.',
                properties: {
                    workType: { type: 'object', description: '{todo, queuedPrompt, chatPrompt}: a process id or `none` each; `todo` is a proposal.' },
                    defaultRole: { type: 'string', description: 'A folder of `_ai/roles/`.' },
                    guidelines: { type: 'object', description: 'Aspect → choice (tomAi_getAspectGuidelines).' },
                    defaultProfile: { type: 'string', description: 'The Anthropic profile its items run with.' },
                    autoSend: { type: 'boolean', description: 'Its queue sends by itself. Default: the start values.' },
                },
            },
            session: {
                type: 'object',
                description: 'Its default session `default@<run>`.',
                properties: {
                    basedOn: { type: 'string', description: 'Default `default@default`.' },
                    mode: { type: 'string', enum: ['continue', 'per-prompt', 'per-iteration'] },
                    profile: { type: 'string', description: 'An Anthropic profile id.' },
                },
            },
            hidden: { type: 'boolean', description: 'Hidden in the Prompt Queue editor and the Runs list.' },
            variables: { type: 'object', description: 'Custom chat variables of the lane: name → text.' },
            agentGroup: { type: 'string', description: 'Its home agent group (the chat variable `agent-group`). Default: its release\'s group for a release lane, else `default`.' },
            agentRole: { type: 'string', enum: ['collaborator', 'supervisor'], description: '`supervisor`: it supervises its group (this window\'s quest only; the user confirms). Default collaborator.' },
            agentRoleReason: { type: 'string', description: 'With agentRole supervisor: why, for the user.' },
        },
        required: ['run'],
    },
    execute: async (input) => {
        const { liveLaneCreationPorts } = await import('./laneCreationLive.js');
        const { agentGroup, agentRole, agentRoleReason, ...lane } = input ?? ({} as CreateLaneWithAgentInput);
        const group = agentGroup?.trim();
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the chat variable's name
        const created = await createProcessRunImpl(liveLaneCreationPorts('agent'), group ? { ...lane, variables: { ...(lane.variables ?? {}), 'agent-group': group } } : lane);
        if (agentRole !== 'supervisor') { return created; }
        const parsed = JSON.parse(created) as { ok?: boolean; quest?: string; run?: string };
        if (!parsed.ok || !parsed.run) { return created; }
        const { liveAgentCollabDeps, homeGroupHere } = await import('./agentCollabLive.js');
        const { claimSupervisorFor } = await import('./agent-collab-tools.js');
        const deps = liveAgentCollabDeps();
        const own = (await import('../utils/workspacePaths.js')).WsPaths.getWorkspaceQuestId();
        const role = !deps ? { ok: false, code: 'notAvailable', error: 'Agent collaboration is not running in this window.' }
            : parsed.quest && parsed.quest !== own ? { ok: false, code: 'otherQuest', error: 'A supervisor role is claimed in the lane\'s own quest window.' }
                : JSON.parse(await claimSupervisorFor(deps, { quest: own, run: parsed.run }, group || homeGroupHere(parsed.run), { reason: agentRoleReason?.trim() || `the lane ${parsed.run} was created to supervise it` })) as Record<string, unknown>;
        return JSON.stringify({ ...parsed, agentRole: role }, null, 2);
    },
};

export const DELETE_PROCESS_RUNS_TOOL: SharedToolDefinition<{ runs: string[]; deleteSessions?: boolean }> = {
    name: 'tomAi_deleteProcessRuns',
    displayName: 'Delete Process Runs',
    description: 'Delete lanes of the active quest (with their chat-variable sets); a standard lane, an unknown one and a lane a todo\'s process in progress runs in (`laneInUse`, naming the todos: reset or finish it first) and a lane with unfinished queue items (`laneHasItems`) are refused, and then nothing is deleted. A deleted lane\'s finished queue items and queue settings go with it. A deleted current lane leaves this window on `default`. The runs\' own sessions (`<session>@<run>`) are deleted with `deleteSessions: true`, else kept and named in `sessionsKept`.' + RUNS_NOTE,
    tags: ['process', 'quest', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: { type: 'object', properties: {
        runs: { type: 'array', items: { type: 'string' }, description: 'The runs to delete.' },
        deleteSessions: { type: 'boolean', description: 'Also delete the runs\' sessions (`<session>@<run>`) with their storage. Default false.' },
    }, required: ['runs'] },
    execute: async (input) => deleteProcessRunsImpl(liveDeps(), input),
};

/** The reset of a run, as tomAi_resetProcess asks for it (processActionService.resetProcessRun without the dialog). */
/** A reset of a todo's process (services/processActionService.ts resetProcessRun on that todo): `todo` unset in a test without todos. */
export type ProcessResetCall = (mode: 'run' | 'process', run: string | undefined, todo?: { quest: string; todoId: string; process: string; owner?: string }) => Promise<
    { ok: true; mode: string; run: string; lines: string[]; markersRemoved: number } | { ok: false; error: string }>;

export async function resetProcessImpl(reset: ProcessResetCall, input: { mode?: string } & TodoModeInput, todoDeps?: TodoProcessModeDeps): Promise<string> {
    const mode = input.mode === 'process' ? 'process' : input.mode === 'run' || input.mode === undefined ? 'run' : undefined;
    if (!mode) { return JSON.stringify({ ok: false, error: '`mode` is `run` (Reset Run) or `process` (Reset Process)' }); }
    const target = targetOf(todoDeps, input);
    if ('refused' in target) { return target.refused; }
    const view = target.view;
    // A todo's process driven by a process item (04_cex4): the reset is the PROCESS view's Abort.
    if (view?.queuedBy) { return JSON.stringify(resetTodoProcess(todoDeps!, view), null, 2); }
    const outcome = await reset(mode, view?.run, view ? viewKey(view) : undefined);
    if (!outcome.ok) { return JSON.stringify(outcome, null, 2); }
    return JSON.stringify({ ok: true, mode: outcome.mode, ...todoFields(view), run: outcome.run, reset: outcome.lines, markersRemoved: outcome.markersRemoved }, null, 2);
}

export const RESET_PROCESS_TOOL: SharedToolDefinition<{ mode?: string } & TodoModeInput> = {
    name: 'tomAi_resetProcess',
    displayName: 'Reset Process',
    description: 'Reset a todo\'s process, as the PROCESS view\'s buttons do (vscimpb91): `mode: "run"` (Reset Run, the default) clears everything process-related — the todo carries the process no more (the todo stays), every level of its stack and its open process-move markers go, every custom chat variable of its lane is cleared; `mode: "process"` (Reset Process) puts it back to its process\'s first position and clears only the variables the process declares as `runParameters`. A process a process item drives: its item is aborted (the entry back to where the item found it). Answers what was reset; written to the quest\'s Q&A journal. Only when the user asked for it.' + TODO_MODE_NOTE,
    tags: ['process', 'quest', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        properties: {
            mode: { type: 'string', enum: ['run', 'process'], description: '`run` (Reset Run, default) or `process` (Reset Process).' },
            ...TODO_PROCESS_PARAMS,
        },
    },
    execute: async (input) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const svc = require('../services/processActionService.js') as typeof import('../services/processActionService');
        return resetProcessImpl((mode, run, todo) => svc.resetProcessRun(mode, run, { confirm: false, source: getCurrentToolContext()?.source ?? 'anthropic', ...(todo ? { todo } : {}) }), input, liveTodoProcessModeDeps());
    },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const QUEST_PROCESS_TOOLS: SharedToolDefinition<any>[] = [
    LIST_PROCESSES_TOOL,
    GET_PROCESS_TOOL,
    GET_PROCESS_STATE_TOOL,
    SET_PROCESS_STATE_TOOL,
    LIST_PROCESS_RUNS_TOOL,
    CREATE_PROCESS_RUN_TOOL,
    DELETE_PROCESS_RUNS_TOOL,
    RESET_PROCESS_TOOL,
];
