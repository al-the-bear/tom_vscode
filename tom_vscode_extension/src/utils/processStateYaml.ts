/**
 * The one serializer of a process stack as a todo's `processes` entry keeps it in `position` (the subtree a run state
 * file holds, collab_execution 04_cex4, release_cycles 02b_rcy1): `{levels: [...], queuedBy?}`, each level as
 * utils/processDefinition.ts writes and reads it (`levelRecord` / `parseLevel`). `queuedBy` names the queue item that
 * drives the process (a process item, services/queuedProcessService.ts); while it is set, the process belongs to that
 * item.
 *
 * The entry's `history` (`{status or position, at, by}`, newest last) is capped by {@link withEntryHistory}; the flow
 * facet's `historyLimit` sets the cap, {@link DEFAULT_FLOW_HISTORY_LIMIT} without one. {@link parseProcessEntry} reads an
 * entry back with its `owner`, `status` and `history`.
 *
 * Pure.
 */

import { EMPTY_PROCESS_STATE, levelRecord, parseLevel, type ProcessState } from './processDefinition';
import type { TodoProcessEntry } from './todoReleaseModel';

/** The moves an entry's `history` keeps when its flow facet names no `historyLimit`. */
export const DEFAULT_FLOW_HISTORY_LIMIT = 10;

/** A stored position read back. */
export interface StoredPosition {
    /** Bottom first; never empty. */
    levels: ProcessState[];
    /** The process item that drives it. */
    queuedBy?: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The `position` value of `levels` (bottom first), driven by `queuedBy` when given. */
export function positionToYaml(levels: readonly ProcessState[], opts: { queuedBy?: string } = {}): Record<string, unknown> {
    const kept = levels.length ? levels : [{ ...EMPTY_PROCESS_STATE }];
    return { levels: kept.map(levelRecord), ...(opts.queuedBy ? { queuedBy: opts.queuedBy } : {}) };
}

/**
 * A stored `position` read back: `{levels, queuedBy?}`, an older single level (a mapping with `process`), or nothing
 * readable (one empty level).
 */
export function positionFromYaml(raw: unknown): StoredPosition {
    if (!isObject(raw)) { return { levels: [{ ...EMPTY_PROCESS_STATE }] }; }
    const queuedBy = typeof raw.queuedBy === 'string' && raw.queuedBy ? raw.queuedBy : undefined;
    const levels = Array.isArray(raw.levels)
        ? raw.levels.filter(isObject).map((l) => parseLevel(l))
        : typeof raw.process === 'string' ? [parseLevel(raw)] : [];
    return { levels: levels.length ? levels : [{ ...EMPTY_PROCESS_STATE }], ...(queuedBy ? { queuedBy } : {}) };
}

/** One recorded move of an entry. */
export type ProcessEntryMove = NonNullable<TodoProcessEntry['history']>[number];

/** `history` with `move` appended (newest last), the oldest dropped beyond `limit`. */
export function withEntryHistory(history: TodoProcessEntry['history'], move: ProcessEntryMove, limit: number = DEFAULT_FLOW_HISTORY_LIMIT): ProcessEntryMove[] {
    return [...(history ?? []), move].slice(-Math.max(1, limit));
}

/**
 * A `processes` entry read back: `process` (required), `owner`, `run`, `position`, `variables`, `status` and `history`
 * (each move with `at` and a `status` or a `position`; others are dropped); undefined when it names no process.
 */
export function parseProcessEntry(raw: unknown): TodoProcessEntry | undefined {
    if (!isObject(raw) || typeof raw.process !== 'string' || !raw.process) { return undefined; }
    const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
    const history = Array.isArray(raw.history)
        ? raw.history.filter(isObject).filter((h) => str(h.at) && (str(h.status) || h.position !== undefined)).map((h): ProcessEntryMove => ({
            ...(str(h.status) ? { status: str(h.status) } : { position: h.position }),
            at: str(h.at)!,
            ...(str(h.by) ? { by: str(h.by) } : {}),
        }))
        : undefined;
    const variables = isObject(raw.variables)
        ? Object.fromEntries(Object.entries(raw.variables).filter(([, v]) => typeof v === 'string')) as Record<string, string>
        : undefined;
    return {
        process: raw.process,
        ...(str(raw.owner) ? { owner: str(raw.owner) } : {}),
        ...(str(raw.run) ? { run: str(raw.run) } : {}),
        ...(raw.position !== undefined && raw.position !== null ? { position: raw.position } : {}),
        ...(variables ? { variables } : {}),
        ...(str(raw.status) ? { status: str(raw.status) } : {}),
        ...(history?.length ? { history } : {}),
    };
}
