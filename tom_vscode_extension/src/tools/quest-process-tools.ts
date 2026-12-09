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
import { DEFAULT_RUN_NO_PROCESS, defaultRunRefusesProcess, normalizeRun } from '../utils/processRuns';
import { getCurrentToolContext } from '../services/tool-execution-context';
import {
    getTodoProcessState, liveTodoProcessModeDeps, resetTodoProcess, resolveTodoProcess, setTodoProcessState,
    type TodoModeInput, type TodoProcessModeDeps,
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
    /** The window's run. */
    currentRun?(): string;
    /** The quest's runs, the last changed first. */
    runs?(): Array<{ run: string; changed: string | null; process: string; position: string; levels: number; current: boolean }>;
    selectRun?(run: string): ProcessChangeResult;
    createRun?(run: string, process: string | undefined, select: boolean, subject?: string): ProcessChangeResult;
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

/** `fn` on `run` when one is named and the deps know runs; else on the window's run. */
function onRun<T extends object>(deps: ProcessToolDeps, run: string | undefined, fn: () => T): T | { ok: false; error: string } {
    return run && deps.withRun ? deps.withRun(run, fn) : fn();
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

export async function getProcessStateImpl(deps: ProcessToolDeps, input: { level?: number; run?: string } & TodoModeInput = {}, todoDeps?: TodoProcessModeDeps): Promise<string> {
    // A todo's process driven by a process item (04_cex4): `todoId`, or the calling process item's own.
    const todoView = resolveTodoProcess(todoDeps, input);
    if (todoView) { return JSON.stringify(getTodoProcessState(todoDeps!, todoView, input.level), null, 2); }
    const answer = onRun(deps, input.run, () => {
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
            quest: deps.activeQuest(),
            ...(deps.currentRun ? { run: input.run || deps.currentRun() } : {}),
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

/** The `run` argument of the process-state tools. */
const RUN_PARAM = { run: { type: 'string', description: 'A run of the quest (tomAi_listProcessRuns) to read / move instead of the window\'s current run; it is not selected.' } };

/** The todo of a process item (04_cex4): its process is read (and, from a prompt of the item, moved) through the todo. */
export const TODO_PROCESS_PARAMS = {
    todoId: { type: 'string', description: 'A todo (an id of this quest or `<quest>/<id>`) whose process a process item drives: its `processes` entry is read or moved instead of a run. Default inside a prompt of a process item (or of its step\'s items): the item\'s todo. Not with `run`.' },
    process: { type: 'string', description: 'With `todoId`: the process, when the todo carries several.' },
};
const TODO_MODE_NOTE = ' `todoId`: a todo\'s process a process item drives (doc/llm_tools.md § 10).';

export const GET_PROCESS_STATE_TOOL: SharedToolDefinition<{ level?: number; run?: string }> = {
    name: 'tomAi_getProcessState',
    displayName: 'Get Process State',
    description:
        'Where the active quest is in its process: `state` `{process, phase, phaseIteration, step, ' +
        'stepIteration, substep, substepIteration, completed}` (empty strings when no process is set; ' +
        '`completed` once the last step is done), the `role` ' +
        'the current step names, and `context` — the same Markdown block the system prompt carries. ' +
        'A position that declares `documents:` (a review step) adds `documents`: each `{label, path, exists, opensIn}` resolved from the run\'s chat variables (`unresolved` names a placeholder without a value; a file of a group — `paths`, or `fromVariable`, a chat variable holding comma-separated paths — carries the entry\'s label as `group`, an empty group one entry with `empty`); the PROCESS view links the same. ' +
        'With subprocesses or branches running, `level` reads another level of the quest\'s process stack ' +
        '(0 the quest\'s own process, -1 the running level and the default). ' +
        'The state is kept in a todo\'s `processes` entry: the todo process the window shows in its lane (picked in the PROCESS view) — `run` reads the one lane `run` shows (default: the window\'s lane, answered as `run`).' + TODO_MODE_NOTE,
    tags: ['process', 'quest', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: { type: 'object', properties: { level: { type: 'number', description: 'Level of the process stack: 0 the bottom, -1 the top (default), -2 the one below it.' }, ...RUN_PARAM, ...TODO_PROCESS_PARAMS } },
    execute: async (input: { level?: number; run?: string } & TodoModeInput) => getProcessStateImpl(liveDeps(), input ?? {}, liveTodoProcessModeDeps()),
};

// ===========================================================================
// tomAi_setProcessState
// ===========================================================================

export async function setProcessStateImpl(deps: ProcessToolDeps, input: ProcessChange & { run?: string; leaveOut?: string; decide?: string; reason?: string } & TodoModeInput, todoDeps?: TodoProcessModeDeps): Promise<string> {
    // A todo's process driven by a process item (04_cex4): moved only from a prompt of that item or of its step's items.
    // With `todoId`, `process` names the todo's process; without it, `process` keeps its meaning (switching the process),
    // which a process item refuses.
    const { todoId, ...withoutTodo } = input;
    const todoView = resolveTodoProcess(todoDeps, { todoId, process: todoId ? input.process : undefined, run: input.run });
    if (todoView) {
        const { run: _r, reason: _why, process: named, ...move } = withoutTodo;
        return JSON.stringify(setTodoProcessState(todoDeps!, todoView, { ...move, ...(!todoId && named !== undefined ? { process: named } : {}) }), null, 2);
    }
    input = withoutTodo as typeof input;
    const { run, leaveOut, decide, reason, ...change } = input;
    if (decide !== undefined) {
        if (Object.keys(change).length || leaveOut !== undefined) { return JSON.stringify({ ok: false, error: '`decide` goes alone (with `reason`): it chooses the target of the running decision step, and moves nothing else' }); }
        if (typeof decide !== 'string' || decide.trim() === '') { return JSON.stringify({ ok: false, error: '`decide` names a target of the decision step: its label or its `to`' }); }
        if (!deps.decide) { return JSON.stringify({ ok: false, error: 'deciding is not available here' }); }
        const answer = onRun(deps, run, () => {
            const result = deps.decide!(decide, typeof reason === 'string' ? reason : '');
            if (!result.ok) { return result; }
            const jump = result.state.jumps?.[result.state.jumps.length - 1];
            return { ok: true, ...(run ? { run } : {}), state: result.state, ...(result.state.decide ? { decided: 'recorded: the process jumps when this step\'s run ends' } : { jumped: jump ?? null }) };
        });
        return JSON.stringify(answer, null, 2);
    }
    if (reason !== undefined) { return JSON.stringify({ ok: false, error: '`reason` goes with `decide`' }); }
    if (leaveOut !== undefined) {
        if (Object.keys(change).length) { return JSON.stringify({ ok: false, error: '`leaveOut` goes alone: it records that the running phase or step is left out, and moves nothing else' }); }
        if (typeof leaveOut !== 'string') { return JSON.stringify({ ok: false, error: '`leaveOut` is the reason, as text' }); }
        if (!deps.leaveOut) { return JSON.stringify({ ok: false, error: 'leaving out is not available here' }); }
        const answer = onRun(deps, run, () => {
            const result = deps.leaveOut!(leaveOut);
            if (!result.ok) { return result; }
            return { ok: true, ...(run ? { run } : {}), state: result.state, leftOut: result.state.leaveOut ?? 'done' };
        });
        return JSON.stringify(answer, null, 2);
    }
    // The `default` run runs no process: a process is started in a run of its own (tomAi_createProcessRun).
    const targetRun = run ? normalizeRun(run) : deps.currentRun?.();
    if (typeof change.process === 'string' && targetRun !== undefined && defaultRunRefusesProcess(targetRun, change.process)) {
        return JSON.stringify({ ok: false, error: `${DEFAULT_RUN_NO_PROCESS} (tomAi_createProcessRun {run, process})` });
    }
    const answer = onRun(deps, run, () => {
        const roleBefore = deps.currentRole();
        const result = deps.apply(change);
        if (!result.ok) { return result; }
        // The state is set by hand now: a step still running from a Proceed no longer moves it.
        // Only outputs set (the subprocess's agent recording its result) moves nothing: the step runs on.
        const onlyOutputs = Object.keys(change).every((k) => k === 'outputs');
        const markersRemoved = onlyOutputs ? 0 : (deps.dropRunMarkers ? deps.dropRunMarkers(run) : deps.dropProcessMoveMarkers());
        const role = deps.currentRole();
        return {
            ok: true, ...(run ? { run } : {}), state: result.state, role, roleChanged: role !== roleBefore && role !== '',
            ...(markersRemoved > 0 ? { processMoveMarkersRemoved: markersRemoved } : {}),
        };
    });
    return JSON.stringify(answer, null, 2);
}

export const SET_PROCESS_STATE_TOOL: SharedToolDefinition<ProcessChange & { run?: string; leaveOut?: string; decide?: string; reason?: string }> = {
    name: 'tomAi_setProcessState',
    displayName: 'Set Process State',
    description:
        'Move the active quest in its process — the running (top) level of its process stack: `process` ("" clears it; leaves every level), `phase`, `step`, `substep` (applied in that order, each starting at its first child), the iterations (repeatable levels only), `completed: true`. Every name is checked against the definition; a refusal changes nothing. In a subprocess, `outputs` sets its declared outputs (handed back to the step that started it when it finishes; a required one must be set first). Answers `{state, role, roleChanged}` (a step\'s role becomes the `role` chat variable). Setting the state removes a Proceed\'s process-move marker. `leaveOut` (alone; the reason): the running phase or step whose `when:` you judge does not hold is left out and recorded — when its Proceed run ends, at once without one. `decide` (with `reason`, alone): at a decision step you judge, the target it goes to (its label or `to`) — the process jumps there when the step\'s Proceed run ends, at once without one, and records the jump. `run` moves another run of the quest (tomAi_listProcessRuns) instead of the window\'s current one. `todoId`: a todo\'s process a process item drives, moved only from its prompts (doc/llm_tools.md § 10).',
    tags: ['process', 'quest', 'tom-ai-chat'],
    readOnly: false,
    // Like tomAi_writeChatVariable: state, not content, and visible live in
    // the PROCESS view — an approval prompt per move would only get in the way.
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        properties: {
            process: { type: 'string', description: 'Process id; "" clears the quest\'s process state.' },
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
            ...RUN_PARAM,
            todoId: { type: 'string', description: 'A todo whose process a process item drives: its `processes` entry is moved (`decide`, or phase / step / sub-step and iterations), only from a prompt of that item or of its step\'s items (`queuedByAnother` else, `noProcessItem` without a driving item). With it, `process` names the todo\'s process when it carries several. Default inside such a prompt: the item\'s todo. Not with `run`.' },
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
        currentRun: () => store().currentRun,
        runs: () => store().runs(),
        selectRun: (run) => store().selectRun(run),
        createRun: (run, process, select, subject) => store().createRun(run, process, source, select, subject),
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
// Runs: tomAi_listProcessRuns, tomAi_createProcessRun, tomAi_selectProcessRun, tomAi_deleteProcessRuns
// ===========================================================================

const RUNS_NOTE = ' A run is a process position of its own in the quest (its own state file, any process); `default` is the quest\'s own position, always there and never deleted, and runs no process (a process runs in a run of its own).';

function needRuns(deps: ProcessToolDeps): string | null {
    return deps.runs && deps.currentRun ? null : JSON.stringify({ ok: false, error: 'runs are not available here' });
}

export async function listProcessRunsImpl(deps: ProcessToolDeps): Promise<string> {
    const missing = needRuns(deps);
    if (missing) { return missing; }
    return JSON.stringify({ ok: true, quest: deps.activeQuest(), currentRun: deps.currentRun!(), runs: deps.runs!() }, null, 2);
}

export async function createProcessRunImpl(deps: ProcessToolDeps, input: { run: string; process?: string; select?: boolean; subject?: string }): Promise<string> {
    if (!deps.createRun) { return JSON.stringify({ ok: false, error: 'runs are not available here' }); }
    if (typeof input.run !== 'string' || !input.run.trim()) { return JSON.stringify({ ok: false, error: '`run` is required: the new run\'s name' }); }
    if (input.subject !== undefined && typeof input.subject !== 'string') { return JSON.stringify({ ok: false, error: '`subject` must be a text: what the run works on' }); }
    const run = input.run.trim();
    const result = deps.createRun(run, input.process || undefined, input.select !== false, input.subject);
    if (!result.ok) { return JSON.stringify(result, null, 2); }
    // What the run works on: its name, or the subject given (vscimpb156); none for a process that does not declare it.
    const subject = deps.subjectOf?.(run);
    return JSON.stringify({ ok: true, run, selected: input.select !== false, ...(subject ? { subject } : {}), state: result.state }, null, 2);
}

export async function selectProcessRunImpl(deps: ProcessToolDeps, input: { run: string }): Promise<string> {
    if (!deps.selectRun) { return JSON.stringify({ ok: false, error: 'runs are not available here' }); }
    const result = deps.selectRun(input.run ?? '');
    return JSON.stringify(result.ok ? { ok: true, run: deps.currentRun?.() ?? input.run, state: result.state } : result, null, 2);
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
    description: 'The runs of the active quest, the last changed first: each `{run, process, position, levels, changed, current, subject?}` (`current`: the run this window works on, also `currentRun`; `subject`: what the run works on, its `process-subject` chat variable, when set).' + RUNS_NOTE,
    tags: ['process', 'quest', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    execute: async () => listProcessRunsImpl(liveDeps()),
};

export const CREATE_PROCESS_RUN_TOOL: SharedToolDefinition<{ run: string; process?: string; select?: boolean; subject?: string }> = {
    name: 'tomAi_createProcessRun',
    displayName: 'Create Process Run',
    description: 'Create a run of the active quest: `run` its name (letters, digits, `_`, `-`), `process` the process it follows from its first position (any process; default none yet). It is selected in this window unless `select: false`. Its default session `default@<run>` is created at once, based on `default@default` (the default run\'s default session): the queue\'s session for an item of the run that names none, the session a panel goes to when it switches to the run. A process that declares `process-subject` in its `runParameters` gets it preset with the run\'s name (answered as `subject`), or `subject` when given. Refused: a taken name, `default`, an unknown process, a `subject` for a process that does not declare `process-subject` in its runParameters (or for no process).' + RUNS_NOTE,
    tags: ['process', 'quest', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        properties: {
            run: { type: 'string', description: 'The new run\'s name, e.g. a change id.' },
            process: { type: 'string', description: 'The process it follows (tomAi_listProcesses). Default: none yet.' },
            select: { type: 'boolean', description: 'Work on it in this window from now on. Default true.' },
            subject: { type: 'string', description: 'What the run works on (its `process-subject` chat variable), written instead of the run\'s name; only for a process that declares `process-subject` in its runParameters.' },
        },
        required: ['run'],
    },
    execute: async (input) => createProcessRunImpl(liveDeps(getCurrentToolContext()?.source ?? 'anthropic'), input),
};

export const SELECT_PROCESS_RUN_TOOL: SharedToolDefinition<{ run: string }> = {
    name: 'tomAi_selectProcessRun',
    displayName: 'Select Process Run',
    description: 'Work on another run of the active quest in this window: the PROCESS view, the process chat variables, the system prompt\'s process context and the process tools without `run` follow it. Answers its state.' + RUNS_NOTE,
    tags: ['process', 'quest', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: { type: 'object', properties: { run: { type: 'string', description: 'The run (tomAi_listProcessRuns); `default` the quest\'s own position.' } }, required: ['run'] },
    execute: async (input) => selectProcessRunImpl(liveDeps(), input),
};

export const DELETE_PROCESS_RUNS_TOOL: SharedToolDefinition<{ runs: string[]; deleteSessions?: boolean }> = {
    name: 'tomAi_deleteProcessRuns',
    displayName: 'Delete Process Runs',
    description: 'Delete runs of the active quest (their state files and chat-variable sets); `default` and an unknown run are refused and then nothing is deleted. A deleted current run leaves this window on `default`. The runs\' own sessions (`<session>@<run>`) are deleted with `deleteSessions: true`, else kept and named in `sessionsKept`.' + RUNS_NOTE,
    tags: ['process', 'quest', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: { type: 'object', properties: {
        runs: { type: 'array', items: { type: 'string' }, description: 'The runs to delete.' },
        deleteSessions: { type: 'boolean', description: 'Also delete the runs\' sessions (`<session>@<run>`) with their storage. Default false.' },
    }, required: ['runs'] },
    execute: async (input) => deleteProcessRunsImpl(liveDeps(), input),
};

/** The reset of a run, as tomAi_resetProcess asks for it (processActionService.resetProcessRun without the dialog). */
export type ProcessResetCall = (mode: 'run' | 'process', run: string | undefined) => Promise<
    { ok: true; mode: string; run: string; lines: string[]; markersRemoved: number } | { ok: false; error: string }>;

export async function resetProcessImpl(reset: ProcessResetCall, input: { mode?: string; run?: string } & TodoModeInput, todoDeps?: TodoProcessModeDeps): Promise<string> {
    // A todo's process driven by a process item (04_cex4): the reset is the PROCESS view's Abort.
    if (input.todoId?.trim()) {
        const view = resolveTodoProcess(todoDeps, input);
        if (view) { return JSON.stringify(resetTodoProcess(todoDeps!, view), null, 2); }
        return JSON.stringify({ ok: false, error: 'todo processes are not available here' });
    }
    const mode = input.mode === 'process' ? 'process' : input.mode === 'run' || input.mode === undefined ? 'run' : undefined;
    if (!mode) { return JSON.stringify({ ok: false, error: '`mode` is `run` (Reset Run) or `process` (Reset Process)' }); }
    const outcome = await reset(mode, input.run?.trim() || undefined);
    if (!outcome.ok) { return JSON.stringify(outcome, null, 2); }
    return JSON.stringify({ ok: true, mode: outcome.mode, run: outcome.run, reset: outcome.lines, markersRemoved: outcome.markersRemoved }, null, 2);
}

export const RESET_PROCESS_TOOL: SharedToolDefinition<{ mode?: string; run?: string }> = {
    name: 'tomAi_resetProcess',
    displayName: 'Reset Process Run',
    description: 'Reset a run of the active quest, as the PROCESS view\'s buttons do (vscimpb91): `mode: "run"` (Reset Run, the default) clears everything process-related — the run goes to no process yet (`default` too: it runs no process), every level of its process stack and its open process-move markers go, every custom chat variable of the run is cleared; `mode: "process"` (Reset Process) puts the run back to its process\'s first position and clears only the chat variables the process declares as `runParameters`. `run` defaults to the window\'s run. Answers what was reset; it is written to the quest\'s Q&A journal. Only when the user asked for it.' + RUNS_NOTE,
    tags: ['process', 'quest', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        properties: {
            mode: { type: 'string', enum: ['run', 'process'], description: '`run` (Reset Run, default) or `process` (Reset Process).' },
            run: { type: 'string', description: 'The run to reset (tomAi_listProcessRuns). Default: the window\'s run.' },
            todoId: { type: 'string', description: 'A todo whose process a process item drives: the reset aborts that item (its stop, the todo\'s `processes` entry back to where the item found it). Not with `run`.' },
            process: TODO_PROCESS_PARAMS.process,
        },
    },
    execute: async (input) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const svc = require('../services/processActionService.js') as typeof import('../services/processActionService');
        return resetProcessImpl((mode, run) => svc.resetProcessRun(mode, run, { confirm: false, source: getCurrentToolContext()?.source ?? 'anthropic' }), input, liveTodoProcessModeDeps());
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
    SELECT_PROCESS_RUN_TOOL,
    DELETE_PROCESS_RUNS_TOOL,
    RESET_PROCESS_TOOL,
];
