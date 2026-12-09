/**
 * Starting a process on a todo (release_cycles 02b_rcy1c): tomAi_startProcess and *Start process…* in the todo panel
 * and the todo editor. The todo's `processes` entry is written at the process's first position — a state-only process
 * (a flow facet alone) at its facet's `start` — in lane `run`, with the declared variables given; nothing is queued
 * (Proceed in the PROCESS view, or a process item, runs it).
 *
 * - **The lane** defaults to the calling queue item's, else the window's; `default` runs no process and a `rel-…` lane
 *   is only the release start's (utils/processRuns.ts `processLaneError`).
 * - **Refused:** an unknown todo (`unknownTodo`) or process (`unknownProcess`), the process already on the todo
 *   (`processAlreadyStarted`), a lane a process may not run in (`laneRefused`), a variable the process does not
 *   declare (`undeclaredVariable`).
 * - **A pointer entry** is not written as such: its record is (in its own quest), and the answer names it (`record`).
 *
 * Everything outside through ports; vscode-free.
 */

import { startEntry, type FlowFacet } from '../utils/processFlowFacet';
import { entryOf, withEntry } from '../utils/processItem';
import { positionToYaml } from '../utils/processStateYaml';
import { normalizeRun, processLaneError } from '../utils/processRuns';
import { PROCESS_SUBJECT_VARIABLE, presetProcessSubject, type ProcessDefinition, type ProcessState } from '../utils/processDefinition';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';

export interface ProcessStartPorts {
    /** The window's quest. */
    windowQuest(): string;
    /** The todo `id` of `quest`, a pointer resolved: the record's quest and id, `pointer` when it was one. */
    todo(quest: string, id: string): { quest: string; id: string; pointer: boolean; entries: TodoProcessEntry[] } | undefined;
    /** Process `id`: its definition (prompts) and its facet; undefined when there is no such process. */
    process(id: string): { definition?: ProcessDefinition; facet?: FlowFacet } | undefined;
    /** A process's first position, past what its conditions leave out. */
    firstPosition(def: ProcessDefinition): ProcessState[];
    /** The calling queue item's lane, when a queue item calls. */
    callerLane(): string | undefined;
    /** The window's lane. */
    windowLane(): string;
    /** Write `entries` as the record's `processes` (through the todo writers). */
    write(quest: string, id: string, entries: TodoProcessEntry[]): void;
    /** `YYYY-MM-DDTHH:MM:SS±HH:MM`. */
    now(): string;
}

export interface StartProcessInput {
    questId?: string;
    todoId: string;
    process: string;
    run?: string;
    variables?: Record<string, string>;
}

export type StartProcessResult =
    | { ok: true; quest: string; todo: string; record?: string; process: string; kind: 'process' | 'flow'; run: string; position?: ProcessState; status?: string; variables?: Record<string, string> }
    | { ok: false; code: string; error: string };

/** Start `input.process` on the todo; `by` records who (`agent`, `user`, `tool`); `releaseStart` lets a `rel-…` lane through. */
export function startProcess(ports: ProcessStartPorts, input: StartProcessInput, by: 'agent' | 'user' | 'tool', opts: { releaseStart?: boolean } = {}): StartProcessResult {
    const fail = (code: string, error: string): StartProcessResult => ({ ok: false, code, error });
    const todoId = String(input.todoId ?? '').trim();
    const processId = String(input.process ?? '').trim();
    if (!todoId) { return fail('todoRequired', '`todoId` is required: the todo the process runs on'); }
    if (!processId) { return fail('processRequired', '`process` is required: the process to start'); }
    const slash = todoId.indexOf('/');
    const [quest, id] = slash > 0 ? [todoId.slice(0, slash), todoId.slice(slash + 1)] : [input.questId?.trim() || ports.windowQuest(), todoId];
    const todo = ports.todo(quest, id);
    if (!todo) { return fail('unknownTodo', `no todo "${id}" in quest ${quest}`); }
    const proc = ports.process(processId);
    if (!proc || (!proc.definition && !proc.facet)) { return fail('unknownProcess', `no process "${processId}" under _ai/processes/ (or it is not valid)`); }
    if (entryOf(todo.entries, processId)) {
        return fail('processAlreadyStarted', `the todo ${todo.quest}/${todo.id} carries the process ${processId} already: move it with tomAi_setProcessState (or tomAi_setFlowStatus), or reset it first`);
    }
    const run = normalizeRun(input.run?.trim() || ports.callerLane() || ports.windowLane());
    const laneRefused = processLaneError(run, opts);
    if (laneRefused) { return fail('laneRefused', `${laneRefused}; name the lane with \`run\``); }
    const declared = proc.definition?.runParameters ?? [];
    const given = Object.entries(input.variables ?? {}).filter(([, v]) => v !== undefined && v !== null && String(v) !== '');
    const undeclared = given.map(([k]) => k).filter((k) => !declared.includes(k));
    if (undeclared.length) {
        return fail('undeclaredVariable', `the process ${processId} declares no variable ${undeclared.map((k) => `"${k}"`).join(', ')} (its runParameters: ${declared.length ? declared.join(', ') : 'none'})`);
    }
    const variables: Record<string, string> = Object.fromEntries(given.map(([k, v]) => [k, String(v)]));
    // A process that declares `process-subject` gets it preset with the lane's name unless one is given (vscimpb156).
    const preset = presetProcessSubject(proc.definition, run, variables[PROCESS_SUBJECT_VARIABLE]);
    if (preset !== undefined) { variables[PROCESS_SUBJECT_VARIABLE] = preset; }
    const at = ports.now();
    let entry: TodoProcessEntry;
    let position: ProcessState | undefined;
    if (proc.definition) {
        const levels = ports.firstPosition(proc.definition);
        position = levels[levels.length - 1];
        const pos = positionToYaml(levels);
        entry = { process: processId, run, position: pos, history: [{ position: JSON.parse(JSON.stringify(pos)) as unknown, at, by }] };
    } else {
        entry = { ...startEntry(proc.facet!, processId, by, at), run };
    }
    if (Object.keys(variables).length) { entry.variables = variables; }
    ports.write(todo.quest, todo.id, withEntry(todo.entries, entry));
    return {
        ok: true, quest, todo: id, ...(todo.pointer ? { record: `${todo.quest}/${todo.id}` } : {}),
        process: processId, kind: proc.definition ? 'process' : 'flow', run,
        ...(position ? { position } : { status: entry.status }),
        ...(entry.variables ? { variables: entry.variables } : {}),
    };
}

/** The dialogs of *Start process…* (vscode in the todo panel's host; fakes in tests). Each answers undefined when dismissed. */
export interface StartProcessUi {
    /** The lane: one of `lanes` (the suggested one first) or a new name; undefined when dismissed. */
    pickLane(lanes: readonly string[], suggested: string | undefined): Promise<string | undefined>;
    /** A declared variable's value: '' leaves it unset; undefined when dismissed. */
    inputVariable(name: string, process: string): Promise<string | undefined>;
}

/**
 * *Start process…* after the process is picked (the todo panel, the todo editor): the lane, then each variable the
 * process declares, then {@link startProcess} as the user. Undefined when a dialog was dismissed (nothing started).
 */
export async function startProcessFlow(
    ports: ProcessStartPorts, ui: StartProcessUi, lanes: readonly string[], input: { questId?: string; todoId: string; process: string },
): Promise<StartProcessResult | undefined> {
    const proc = ports.process(input.process);
    // A lane a process may run in: no `default`, no release lane.
    const usable = lanes.filter((l) => !processLaneError(l));
    const window = ports.windowLane();
    const suggested = usable.includes(window) ? window : usable[0];
    const run = await ui.pickLane([...(suggested ? [suggested] : []), ...usable.filter((l) => l !== suggested)], suggested);
    if (run === undefined) { return undefined; }
    const variables: Record<string, string> = {};
    for (const name of proc?.definition?.runParameters ?? []) {
        const v = await ui.inputVariable(name, input.process);
        if (v === undefined) { return undefined; }
        if (v.trim()) { variables[name] = v.trim(); }
    }
    return startProcess(ports, { ...input, run: run.trim(), ...(Object.keys(variables).length ? { variables } : {}) }, 'user');
}
