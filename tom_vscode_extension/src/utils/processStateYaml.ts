/**
 * The one serializer of a process stack as a todo's `processes` entry keeps it in `position` (the subtree a run state
 * file holds, collab_execution 04_cex4, release_cycles 02b_rcy1): `{levels: [...], queuedBy?}`, each level as
 * utils/processDefinition.ts writes and reads it (`levelRecord` / `parseLevel`). `queuedBy` names the queue item that
 * drives the process (a process item, services/queuedProcessService.ts); while it is set, the process belongs to that
 * item.
 *
 * Pure.
 */

import { EMPTY_PROCESS_STATE, levelRecord, parseLevel, type ProcessState } from './processDefinition';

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
