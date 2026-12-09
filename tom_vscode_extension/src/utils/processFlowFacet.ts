/**
 * A process's flow facet (release_cycles 02b_rcy1): `_ai/processes/<id>/<id>.flow.yaml`, the statuses a process's
 * state takes in a todo's `processes` entry, the transitions between them and who may make each, and the core status
 * each end status gives the todo. A process with a facet and no `<id>.process.yaml` is a state-only process (e.g.
 * `negotiation`, `tracking`). The schema is `_ai/schemas/yaml/flow-facet.schema.json` (`flow-facet/1.0`), bundled as
 * `src/config/process-flow.schema.json`.
 *
 * - **Reading:** {@link parseFlowYaml} / {@link validateFlowFacet} — the schema's shape and the rules it cannot say:
 *   `start` and every transition name declared statuses; every end status has a mapping; no end status has an
 *   outgoing transition unless the transition is marked `reopen: true`.
 * - **Moving:** {@link allowedTransition} checks one move against the facet and the actor; {@link applyTransition}
 *   makes it on an entry, its history capped at the facet's `historyLimit`.
 * - **The core status:** {@link coreStatusFor} — while any process is not at an end the todo is `in-progress`; when
 *   one ends its mapping sets the core status, and the last one to end wins.
 *
 * Pure.
 */

import { parse } from 'yaml';

import type { TodoProcessEntry } from './todoReleaseModel';
import { DEFAULT_FLOW_HISTORY_LIMIT, withEntryHistory } from './processStateYaml';

export { DEFAULT_FLOW_HISTORY_LIMIT };

/** Who makes a move: an agent's tool call, the user in a panel, the extension's own writers. */
export type FlowActor = 'agent' | 'user' | 'tool';
export const FLOW_ACTORS: readonly FlowActor[] = ['agent', 'user', 'tool'];

/** The core statuses an end status may map to (the todo schema's `status` enum without the group ones). */
export const FLOW_CORE_STATUSES = ['not-started', 'in-progress', 'blocked', 'decision-needed', 'failed', 'completed', 'cancelled'] as const;

export interface FlowStatus {
    id: string;
    label: string;
    end: boolean;
}

export interface FlowTransition {
    from: string;
    to: string;
    by: FlowActor[];
    /** The transition leaves an end status; the todo's core status goes back to `in-progress`. */
    reopen?: boolean;
}

export interface FlowFacet {
    id: string;
    statuses: FlowStatus[];
    start: string;
    transitions: FlowTransition[];
    /** End status → core status. */
    endMapping: Record<string, string>;
    historyLimit: number;
}

export interface FlowProblem {
    /** Where in the facet (`transitions[2].from`); '' for the whole. */
    path: string;
    message: string;
}

export interface FlowParseResult {
    facet?: FlowFacet;
    errors: FlowProblem[];
}

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const TOP_KEYS = ['$schema', 'id', 'statuses', 'start', 'transitions', 'endMapping', 'historyLimit'];
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A facet's YAML text read and checked. */
export function parseFlowYaml(text: string): FlowParseResult {
    let raw: unknown;
    try { raw = parse(text); } catch (e) { return { errors: [{ path: '', message: `not YAML: ${(e as Error).message}` }] }; }
    return validateFlowFacet(raw);
}

/** A parsed facet checked: the schema's shape and the facet's own rules; the facet when there is no error. */
export function validateFlowFacet(raw: unknown): FlowParseResult {
    const errors: FlowProblem[] = [];
    const err = (path: string, message: string): void => { errors.push({ path, message }); };
    if (!isObject(raw)) { return { errors: [{ path: '', message: 'a flow facet is a mapping' }] }; }
    for (const k of Object.keys(raw)) { if (!TOP_KEYS.includes(k)) { err(k, 'is no key of a flow facet'); } }
    for (const k of ['id', 'statuses', 'start', 'transitions', 'endMapping']) { if (raw[k] === undefined) { err(k, 'is required'); } }

    const id = typeof raw.id === 'string' ? raw.id : '';
    if (raw.id !== undefined && !ID.test(id)) { err('id', 'must be a process id (letters, digits, "_" and "-")'); }

    const statuses: FlowStatus[] = [];
    if (raw.statuses !== undefined) {
        if (!Array.isArray(raw.statuses) || !raw.statuses.length) { err('statuses', 'must be a list of at least one status'); }
        (Array.isArray(raw.statuses) ? raw.statuses : []).forEach((s, i) => {
            const at = `statuses[${i}]`;
            if (!isObject(s)) { err(at, 'must be a mapping {id, label, end?}'); return; }
            for (const k of Object.keys(s)) { if (!['id', 'label', 'end'].includes(k)) { err(`${at}.${k}`, 'is no key of a status'); } }
            if (typeof s.id !== 'string' || !ID.test(s.id)) { err(`${at}.id`, 'must be a status id (letters, digits, "_" and "-")'); return; }
            if (typeof s.label !== 'string') { err(`${at}.label`, 'is required (a string)'); }
            if (s.end !== undefined && typeof s.end !== 'boolean') { err(`${at}.end`, 'must be true or false'); }
            if (statuses.some((x) => x.id === s.id)) { err(`${at}.id`, `"${s.id}" is declared twice`); return; }
            statuses.push({ id: s.id, label: typeof s.label === 'string' ? s.label : s.id, end: s.end === true });
        });
    }
    const declared = (s: unknown): boolean => typeof s === 'string' && statuses.some((x) => x.id === s);
    const isEnd = (s: string): boolean => statuses.some((x) => x.id === s && x.end);

    if (raw.start !== undefined && !declared(raw.start)) { err('start', `"${String(raw.start)}" is no declared status`); }

    const transitions: FlowTransition[] = [];
    if (raw.transitions !== undefined && !Array.isArray(raw.transitions)) { err('transitions', 'must be a list'); }
    (Array.isArray(raw.transitions) ? raw.transitions : []).forEach((t, i) => {
        const at = `transitions[${i}]`;
        if (!isObject(t)) { err(at, 'must be a mapping {from, to, by, reopen?}'); return; }
        for (const k of Object.keys(t)) { if (!['from', 'to', 'by', 'reopen'].includes(k)) { err(`${at}.${k}`, 'is no key of a transition'); } }
        let ok = true;
        for (const k of ['from', 'to'] as const) {
            if (!declared(t[k])) { err(`${at}.${k}`, `"${String(t[k])}" is no declared status`); ok = false; }
        }
        const by = Array.isArray(t.by) ? t.by : [];
        if (!Array.isArray(t.by) || !by.length) { err(`${at}.by`, `must list who may make it (${FLOW_ACTORS.join(', ')})`); ok = false; }
        for (const a of by) { if (!FLOW_ACTORS.includes(a as FlowActor)) { err(`${at}.by`, `"${String(a)}" is no actor (${FLOW_ACTORS.join(', ')})`); ok = false; } }
        if (new Set(by).size !== by.length) { err(`${at}.by`, 'names an actor twice'); ok = false; }
        if (t.reopen !== undefined && typeof t.reopen !== 'boolean') { err(`${at}.reopen`, 'must be true or false'); ok = false; }
        if (!ok) { return; }
        const from = t.from as string;
        if (isEnd(from) && t.reopen !== true) {
            err(at, `leaves the end status "${from}": a transition out of an end status must be marked \`reopen: true\``);
            return;
        }
        if (t.reopen === true && !isEnd(from)) { err(`${at}.reopen`, `"${from}" is no end status: only a transition out of an end status is a reopen`); return; }
        transitions.push({ from, to: t.to as string, by: by as FlowActor[], ...(t.reopen === true ? { reopen: true } : {}) });
    });

    const endMapping: Record<string, string> = {};
    if (raw.endMapping !== undefined && !isObject(raw.endMapping)) { err('endMapping', 'must be a mapping from end status to core status'); }
    if (isObject(raw.endMapping)) {
        for (const [k, v] of Object.entries(raw.endMapping)) {
            if (!FLOW_CORE_STATUSES.includes(v as never)) { err(`endMapping.${k}`, `"${String(v)}" is no core status (${FLOW_CORE_STATUSES.join(', ')})`); continue; }
            if (!declared(k)) { err(`endMapping.${k}`, `"${k}" is no declared status`); continue; }
            if (!isEnd(k)) { err(`endMapping.${k}`, `"${k}" is no end status`); continue; }
            endMapping[k] = v as string;
        }
    }
    for (const s of statuses) {
        if (s.end && !(s.id in endMapping) && !errors.some((e) => e.path === `endMapping.${s.id}`)) {
            err('endMapping', `the end status "${s.id}" has no mapping to a core status`);
        }
    }

    let historyLimit = DEFAULT_FLOW_HISTORY_LIMIT;
    if (raw.historyLimit !== undefined) {
        if (typeof raw.historyLimit !== 'number' || !Number.isInteger(raw.historyLimit) || raw.historyLimit < 1) { err('historyLimit', 'must be a whole number of at least 1'); } else { historyLimit = raw.historyLimit; }
    }

    if (errors.length) { return { errors }; }
    return { facet: { id, statuses, start: raw.start as string, transitions, endMapping, historyLimit }, errors };
}

/** Whether `status` is an end status of `facet`. */
export function isEndStatus(facet: FlowFacet, status: string | undefined): boolean {
    return !!status && facet.statuses.some((s) => s.id === status && s.end);
}

/** The status an entry of `facet` is at: its `status`, or the facet's `start` when it has none yet. */
export function currentFlowStatus(facet: FlowFacet, entry: Pick<TodoProcessEntry, 'status'> | undefined): string {
    return entry?.status || facet.start;
}

export type TransitionCheck =
    | { ok: true; transition: FlowTransition; reopen: boolean }
    | { ok: false; reason: string; allowed: FlowTransition[] };

/**
 * Whether `by` may move a process of `facet` from `from` to `to`. Refused with the reason and the moves `by` may make
 * from `from`.
 */
export function allowedTransition(facet: FlowFacet, from: string, to: string, by: FlowActor): TransitionCheck {
    const fromHere = facet.transitions.filter((t) => t.from === from);
    const allowed = fromHere.filter((t) => t.by.includes(by));
    if (!facet.statuses.some((s) => s.id === to)) {
        return { ok: false, reason: `"${to}" is no status of the flow ${facet.id} (${facet.statuses.map((s) => s.id).join(', ')})`, allowed };
    }
    const move = fromHere.find((t) => t.to === to);
    if (!move) {
        return { ok: false, reason: `the flow ${facet.id} has no transition from "${from}" to "${to}"`, allowed };
    }
    if (!move.by.includes(by)) {
        return { ok: false, reason: `the transition "${from}" → "${to}" of the flow ${facet.id} is made by ${move.by.join(' or ')}, not by ${by === 'agent' ? 'an agent' : by === 'user' ? 'the user' : 'a tool'}`, allowed };
    }
    return { ok: true, transition: move, reopen: move.reopen === true };
}

/** One move made by {@link applyTransition}. */
export interface AppliedTransition {
    entry: TodoProcessEntry;
    from: string;
    to: string;
    reopen: boolean;
    /** The process reached an end status. */
    ended: boolean;
    /**
     * The move's note as a line for the todo's `notes` (`[<at>] <process>: <from> → <to> (<by>): <note>`); the history
     * entry keeps `{status, at, by}` only (the todo model's shape).
     */
    noteLine?: string;
}

/**
 * Move `entry` (a process of `facet`) to `to` by `by` at `at`: its `status` set and the move appended to its `history`
 * (newest last, the oldest dropped beyond the facet's `historyLimit`). Throws when the facet does not allow the move —
 * check with {@link allowedTransition} first.
 */
export function applyTransition(facet: FlowFacet, entry: TodoProcessEntry, to: string, by: FlowActor, at: string, note?: string): AppliedTransition {
    const from = currentFlowStatus(facet, entry);
    const check = allowedTransition(facet, from, to, by);
    if (!check.ok) { throw new Error(check.reason); }
    const history = withEntryHistory(entry.history, { status: to, at, by }, facet.historyLimit);
    const text = note?.trim();
    return {
        entry: { ...entry, status: to, history },
        from,
        to,
        reopen: check.reopen,
        ended: isEndStatus(facet, to),
        ...(text ? { noteLine: `[${at}] ${entry.process}${entry.owner ? ` (${entry.owner})` : ''}: ${from} → ${to} (${by}): ${text}` } : {}),
    };
}

/**
 * `entry` started on its facet: at `start`, with the start in its history. A `processes` entry of a state-only process
 * the todo does not carry yet.
 */
export function startEntry(facet: FlowFacet, process: string, by: FlowActor, at: string, owner?: string): TodoProcessEntry {
    return { process, ...(owner ? { owner } : {}), status: facet.start, history: [{ status: facet.start, at, by }] };
}

/** Whether a process with prompts has ended: its stored position's bottom level is `completed: true`. */
export function promptProcessEnded(entry: Pick<TodoProcessEntry, 'position'>): boolean {
    const p = entry.position as { levels?: unknown; completed?: unknown } | undefined;
    if (!isObject(p)) { return false; }
    const levels = Array.isArray(p.levels) ? p.levels : [p];
    const bottom = levels[0];
    return isObject(bottom) && bottom.completed === true;
}

/** The time an entry reached where it is: its newest history entry's `at` (ms), or undefined. */
function lastMoveAt(entry: TodoProcessEntry): number | undefined {
    const h = entry.history ?? [];
    const at = h.length ? Date.parse(h[h.length - 1].at) : NaN;
    return Number.isNaN(at) ? undefined : at;
}

/**
 * The todo's core status by its processes: `in-progress` while any of them is not at an end; when all are at an end,
 * the mapping of the last one to end (a state-only process by its facet's `endMapping`, a process with prompts at
 * `completed: true` mapped to `completed`). The last to end is `justMoved` when it is given (the entry a write just
 * moved), else the one whose newest history entry is newest; entries without a dated history count in list order,
 * before the dated ones. Undefined for no entries, or when an entry's state-only process has no facet (its status
 * cannot be judged).
 */
export function coreStatusFor(
    entries: readonly TodoProcessEntry[],
    facetOf: (process: string) => FlowFacet | undefined,
    justMoved?: Pick<TodoProcessEntry, 'process' | 'owner'>,
): string | undefined {
    if (!entries.length) { return undefined; }
    const ended: Array<{ core: string; at: number | undefined; index: number }> = [];
    for (const [index, e] of entries.entries()) {
        const facet = facetOf(e.process);
        if (e.position !== undefined && e.status === undefined) {
            if (!promptProcessEnded(e)) { return 'in-progress'; }
            ended.push({ core: 'completed', at: lastMoveAt(e), index });
            continue;
        }
        if (!facet) {
            if (e.status === undefined) { return 'in-progress'; }
            return undefined;
        }
        const status = currentFlowStatus(facet, e);
        if (!isEndStatus(facet, status)) { return 'in-progress'; }
        const moved = !!justMoved && justMoved.process === e.process && (justMoved.owner || undefined) === (e.owner || undefined);
        ended.push({ core: facet.endMapping[status], at: moved ? Infinity : lastMoveAt(e), index });
    }
    ended.sort((a, b) => (a.at ?? -Infinity) - (b.at ?? -Infinity) || a.index - b.index);
    return ended[ended.length - 1].core;
}
