/**
 * A todo's processes and their flow statuses (release_cycles 02b_rcy1a): what tomAi_getTodoProcesses reads and
 * tomAi_setFlowStatus writes, and what a panel (actor `user`) or the extension's own writers (actor `tool`) call.
 *
 * - **Reading:** each `processes` entry with its position (a process with prompts) or its status (a state-only process),
 *   its facet's statuses and transitions, and the moves the actor may make from where it is.
 * - **Moving:** one transition of a flow, checked against the facet (utils/processFlowFacet.ts) and the actor; a process
 *   the todo does not carry yet is started at the facet's `start` first. The entry's history is written (capped at the
 *   facet's `historyLimit`), a note goes to the todo's `notes`, and the core status follows {@link coreStatusFor}; a
 *   reopen sets it back to `in-progress`.
 * - **Writing:** through the ports, which re-read the todo before every write and write a pointer entry's record; the
 *   todo writer raises the todo's `on_event` items with `when: flow` (and `status` when the core status changes) — the
 *   answer names the ones the write raises ({@link raisedEvents}).
 *
 * vscode-free.
 */

import { allowedTransition, applyTransition, coreStatusFor, currentFlowStatus, isEndStatus, startEntry, type FlowActor, type FlowFacet } from '../utils/processFlowFacet';
import { entryOf, entryStack, withEntry } from '../utils/processItem';
import { raisedEvents, describeTrigger, type EventTodo } from '../utils/todoEvents';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';
import type { ProcessDefinition } from '../utils/processDefinition';
import { withEntryHistory } from '../utils/processStateYaml';

export { entryProblem, type EntryProblem } from '../utils/processEntryProblems';
import { entryProblem } from '../utils/processEntryProblems';

/** A todo as the flow service reads it: the record, a pointer resolved. */
export interface FlowTodo extends EventTodo {
    quest: string;
    id: string;
    notes?: string;
    /** The stored item types (`issue`: an issue item, moved only through issuekit). */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    item_types?: string[];
}

export interface TodoFlowPorts {
    /** Todo `id` of `quest` read now (a pointer entry: its record, `via` the pointer); undefined when there is none. */
    readTodo(quest: string, id: string): { todo: FlowTodo; via?: { quest: string; id: string } } | undefined;
    /** The flow facet of process `id`, when it has a valid one. */
    facetOf(id: string): FlowFacet | undefined;
    /** Whether process `id` exists: `process` (prompts), `flow` (a state-only process), undefined. */
    kindOf(id: string): 'process' | 'flow' | undefined;
    /** Process `id`'s valid definition (prompts), when it has one: a position is checked against it. */
    definitionOf?(id: string): ProcessDefinition | undefined;
    /** Write `updates` to the record `quest`/`id` through the todo writers (which raise the todo's events). */
    writeTodo(quest: string, id: string, updates: { processes: TodoProcessEntry[]; status?: string; notes?: string }): void;
    /** `YYYY-MM-DDTHH:MM:SS±HH:MM`, now. */
    now(): string;
}

/** A level of a stored position in words: `process › phase › step › substep` (`(completed)` when it ended). */
function levelText(l: { process?: string; phase?: string; step?: string; substep?: string; completed?: boolean }): string {
    return [l.process, l.phase, l.step, l.substep].filter(Boolean).join(' › ') + (l.completed ? ' (completed)' : '');
}

/** One entry as tomAi_getTodoProcesses answers it. */
function entryView(ports: TodoFlowPorts, e: TodoProcessEntry, by: FlowActor): Record<string, unknown> {
    const facet = ports.facetOf(e.process);
    const kind = ports.kindOf(e.process);
    const problem = entryProblem(e, facet, ports.definitionOf?.(e.process));
    const stack = entryStack(e);
    const status = facet && (e.status !== undefined || e.position === undefined) ? currentFlowStatus(facet, e) : e.status;
    return {
        process: e.process,
        ...(e.owner ? { owner: e.owner } : {}),
        ...(e.run ? { run: e.run } : {}),
        kind: kind ?? 'unknown',
        ...(problem ? { problem: problem.code, problemText: problem.message } : {}),
        ...(stack ? { position: stack.levels.map(levelText), ...(stack.queuedBy ? { queuedBy: stack.queuedBy } : {}) } : {}),
        ...(status !== undefined ? { status, ...(facet ? { end: isEndStatus(facet, status), label: facet.statuses.find((s) => s.id === status)?.label ?? status } : {}) } : {}),
        ...(e.variables ? { variables: e.variables } : {}),
        history: e.history ?? [],
        facet: facet
            ? {
                start: facet.start,
                statuses: facet.statuses,
                transitions: facet.transitions,
                endMapping: facet.endMapping,
                historyLimit: facet.historyLimit,
                // The moves the caller may make from where the entry is.
                next: facet.transitions.filter((t) => t.from === (status ?? facet.start) && t.by.includes(by)).map((t) => ({ to: t.to, ...(t.reopen ? { reopen: true } : {}) })),
            }
            : null,
    };
}

export interface GetTodoProcessesInput {
    quest: string;
    todo: string;
}

/** A todo's processes with their positions or statuses and their facets (`by`: whose moves `next` lists). */
export function getTodoProcesses(ports: TodoFlowPorts, input: GetTodoProcessesInput, by: FlowActor = 'agent'): Record<string, unknown> {
    const read = ports.readTodo(input.quest, input.todo);
    if (!read) { return { ok: false, error: `no todo "${input.todo}" in quest ${input.quest}` }; }
    const t = read.todo;
    return {
        ok: true,
        quest: t.quest,
        todo: t.id,
        ...(read.via ? { pointer: `${read.via.quest}/${read.via.id}` } : {}),
        status: t.status ?? null,
        processes: (t.processes ?? []).map((e) => entryView(ports, e, by)),
    };
}

export interface SetFlowStatusInput {
    quest: string;
    todo: string;
    /** The state-only process (a flow facet's id). */
    flow: string;
    status: string;
    /** The entry's owner (entries are unique by process and owner); unset: the entry without an owner. */
    owner?: string;
    note?: string;
}

/**
 * One transition of `flow` on the todo, by `by`. Answers what was written — the entry, the core status, the events
 * the write raises — or the refusal with the moves `by` may make.
 */
export function setFlowStatus(ports: TodoFlowPorts, input: SetFlowStatusInput, by: FlowActor): Record<string, unknown> {
    // An issue's flow moves only through issuekit, which runs the mirror to its GitHub report (build_tom issues_in_quests.md § 9).
    const target = ports.readTodo(input.quest, input.todo)?.todo;
    if (input.flow === 'issue' || (Array.isArray(target?.item_types) && target!.item_types.includes('issue'))) {
        return { ok: false, code: 'issueItem', error: `${input.quest}/${input.todo} is an issue item${input.flow === 'issue' ? '' : ' (item_types: [issue])'}: its flow moves only through issuekit (:analyze, :testing, :verify, :resolve, :close, :reopen, :status, …), which mirrors it to its GitHub report; nothing was written` };
    }
    const facet = ports.facetOf(input.flow);
    if (!facet) {
        const kind = ports.kindOf(input.flow);
        // A facet deleted under entries that carry it: they are read-only (02b_rcy1d).
        const carried = entryOf(ports.readTodo(input.quest, input.todo)?.todo.processes, input.flow, input.owner);
        if (carried?.status !== undefined) {
            return { ok: false, code: 'flowDefinitionMissing', error: `the flow facet ${input.flow}.flow.yaml is gone: the entry is read-only; nothing was written` };
        }
        return { ok: false, code: kind ? 'noFacet' : 'unknownProcess', error: kind ? `the process ${input.flow} has no valid flow facet (${input.flow}.flow.yaml): it has no statuses to set` : `no process "${input.flow}" under _ai/processes/` };
    }
    // Read again right before the write: another writer may have moved it.
    const read = ports.readTodo(input.quest, input.todo);
    if (!read) { return { ok: false, error: `no todo "${input.todo}" in quest ${input.quest}` }; }
    const before = read.todo;
    const at = ports.now();
    const existing = entryOf(before.processes, input.flow, input.owner);
    const started = !existing;
    let entry = existing ?? startEntry(facet, input.flow, by, at, input.owner);
    const from = currentFlowStatus(facet, entry);
    let reopen = false;
    let noteLine: string | undefined;
    // A status the changed facet no longer has (02b_rcy1d) is moved on to any status the facet has, by whoever moves it.
    const fromUnknown = !started && !facet.statuses.some((st) => st.id === from);
    if (fromUnknown) {
        if (!facet.statuses.some((st) => st.id === input.status)) {
            return { ok: false, code: 'unknownStatus', error: `"${input.status}" is no status of the flow ${facet.id} (${facet.statuses.map((st) => st.id).join(', ')}); nothing was written`, status: from };
        }
        const history = withEntryHistory(entry.history, { status: input.status, at, by }, facet.historyLimit);
        const text = input.note?.trim();
        noteLine = `[${at}] ${input.flow}${input.owner ? ` (${input.owner})` : ''}: ${from} (no status of the flow now) → ${input.status} (${by})${text ? `: ${text}` : ''}`;
        entry = { ...entry, status: input.status, history };
    } else if (!(started && input.status === facet.start)) {
        const check = allowedTransition(facet, from, input.status, by);
        if (!check.ok) {
            return {
                ok: false,
                error: `${check.reason}; nothing was written`,
                status: from,
                allowed: check.allowed.map((t) => ({ to: t.to, ...(t.reopen ? { reopen: true } : {}) })),
                by,
            };
        }
        const moved = applyTransition(facet, entry, input.status, by, at, input.note);
        entry = moved.entry;
        reopen = moved.reopen;
        noteLine = moved.noteLine;
    } else if (input.note?.trim()) {
        noteLine = `[${at}] ${input.flow}${input.owner ? ` (${input.owner})` : ''}: started at ${facet.start} (${by}): ${input.note.trim()}`;
    }
    const processes = withEntry(before.processes, entry);
    const core = reopen ? 'in-progress' : coreStatusFor(processes, ports.facetOf, entry);
    const status = core && core !== before.status ? core : undefined;
    const notes = noteLine ? (before.notes?.trim() ? `${before.notes.replace(/\s+$/, '')}\n${noteLine}` : noteLine) : undefined;
    ports.writeTodo(before.quest, before.id, { processes, ...(status ? { status } : {}), ...(notes ? { notes } : {}) });
    const after: EventTodo = { ...before, processes, ...(status ? { status } : {}) };
    return {
        ok: true,
        quest: before.quest,
        todo: before.id,
        ...(read.via ? { pointer: `${read.via.quest}/${read.via.id}` } : {}),
        flow: input.flow,
        ...(input.owner ? { owner: input.owner } : {}),
        by,
        ...(started ? { started: true } : {}),
        from: started ? null : from,
        to: entry.status,
        ...(reopen ? { reopen: true } : {}),
        ...(fromUnknown ? { fromUnknown: true } : {}),
        end: isEndStatus(facet, entry.status),
        coreStatus: status ?? before.status ?? null,
        coreStatusChanged: !!status,
        entry,
        events: raisedEvents(before, after).map((r) => ({ when: r.event.when, trigger: describeTrigger(r.trigger), ...(r.event.instructions ? { instructions: r.event.instructions } : {}), ...(r.event.action ? { action: r.event.action } : {}) })),
    };
}
