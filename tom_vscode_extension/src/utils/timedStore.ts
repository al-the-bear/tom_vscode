/**
 * The timed-request store's data and the edits on it, shared by the window's timer engine
 * (managers/timerEngine.ts) and the writes into a closed quest window's store file
 * (services/timedRequestsRemote.ts). The store is `<host>_<quest>.timed.yaml` in the panel storage folder: each
 * quest's window on each host has its own, so a window's timer holds only its quest's entries. Pure.
 */

import { normalizeTimerGroups, parseTimerOwner, type TimedSkipReason, type TimerGroup, type TimerOwner } from './timerGroups';

export interface ScheduledTime {
    time: string;      // "HH:MM"
    date?: string;     // "YYYY-MM-DD" — one-shot if present
    /** Day-of-week filter: 0=Sun,1=Mon,...,6=Sat. Absent or empty means every day. */
    weekdays?: number[];
}

export type TimedRequestStatus = 'active' | 'paused' | 'completed';

/**
 * What an entry does when it is due. `prompt` (the default) queues its prompt; another kind runs the handler the
 * extension registered for it (TimerEngine.setKindHandler) — `heartbeat`, the quest keeper's heartbeat, which
 * decides itself whether to queue anything; `repeated-todos`, the repeated-todo controller of before (retired by
 * remindrun1: the todo check runs by itself, and the entry is taken out when a window loads the list), queues nothing;
 * `phase-hold-recheck` (08_cex12) looks at the release phase todos' phase holds again and queues nothing;
 * `release-watch` (09_cex2), the release watch, raises a release's state events for its release master and queues
 * nothing else.
 */
export type TimedRequestKind = 'prompt' | 'repeated-todos' | 'heartbeat' | 'phase-hold-recheck' | 'release-watch';

/** The run an entry without one fires into. */
export const DEFAULT_TIMED_RUN = 'default';

export interface TimedRequest {
    id: string;
    /**
     * `prompt` (the default, absent): the entry queues its prompt.
     * `repeated-todos`: the repeated-todo controller of before — retired (remindrun1): the todo check of every quest
     * window releases the repeats by itself, and the engine takes such an entry out when it loads the list.
     */
    kind?: TimedRequestKind;
    /** The lane (run) of the quest the prompt is queued in. */
    run: string;
    /** The named session the prompt runs in; unset: the run's queue default. */
    session?: string;
    /** The process the prompt belongs to (recorded and shown). */
    process?: string;
    /** The timer group the entry belongs to (utils/timerGroups.ts). */
    group?: string;
    /** Who made the entry. */
    owner?: TimerOwner;
    enabled: boolean;
    template: string;
    originalText: string;
    scheduleMode: 'interval' | 'scheduled';
    intervalMinutes?: number;
    scheduledTimes?: ScheduledTime[];
    repeatCount?: number;
    repeatPrefix?: string;
    repeatSuffix?: string;
    sendMaximum?: number;
    sentCount?: number;
    /** Day-of-week filter for interval mode: 0=Sun, 1=Mon … 6=Sat. Absent or empty = fire on any day. */
    intervalWeekdays?: number[];
    lastSentAt?: string;
    /** The last slot handled, fired or skipped: the next interval slot counts from it. */
    lastSlotAt?: string;
    /** The last slot that queued nothing, and why. */
    lastSkippedAt?: string;
    lastSkipReason?: TimedSkipReason;
    status: TimedRequestStatus;
}

/** What a new entry is made of: everything but its id and status; `run` defaults to `default`. */
export type TimedRequestSpec = Omit<TimedRequest, 'id' | 'status' | 'run'> & { run?: string };

/** What a patch may change. */
export type TimedRequestPatch = Partial<Omit<TimedRequest, 'id'>>;

export interface TimerScheduleSlot {
    id: string;
    dayType: 'weekday' | 'first-weekday' | 'last-weekday' | 'day-of-month';
    /** Weekday indexes: 0=Sun,1=Mon,...,6=Sat */
    weekdays?: number[];
    /** Single weekday for first/last-weekday-of-month: 0=Sun..6=Sat */
    monthWeekday?: number;
    /** Months (1-12) for first/last-weekday or day-of-month */
    months?: number[];
    /** Day number 1-31 for day-of-month */
    dayOfMonth?: number;
    /** Start time HH:MM (empty = from midnight) */
    timeFrom?: string;
    /** End time HH:MM (empty = until midnight) */
    timeTo?: string;
}

/** The store file's content. */
export interface TimedStoreData {
    timerActivated: boolean;
    schedule: TimerScheduleSlot[];
    entries: TimedRequest[];
    groups: TimerGroup[];
}

/** One entry as read from the file, made whole (an id from `newId` when it has none). */
export function normalizeTimedEntry(raw: Record<string, unknown>, newId: () => string): TimedRequest {
    const entry = raw as unknown as TimedRequest;
    if (!entry.id) { entry.id = newId(); }
    if (entry.scheduleMode !== 'interval' && entry.scheduleMode !== 'scheduled') { entry.scheduleMode = 'interval'; }
    if (!entry.template) { entry.template = '(None)'; }
    if (typeof entry.originalText !== 'string') { entry.originalText = ''; }
    if (typeof entry.enabled !== 'boolean') { entry.enabled = true; }
    if (entry.status !== 'active' && entry.status !== 'paused' && entry.status !== 'completed') {
        entry.status = entry.enabled ? 'active' : 'paused';
    }
    if (entry.scheduleMode === 'interval' && (!entry.intervalMinutes || entry.intervalMinutes < 1)) { entry.intervalMinutes = 30; }
    if (entry.scheduleMode === 'scheduled' && !Array.isArray(entry.scheduledTimes)) { entry.scheduledTimes = []; }
    entry.repeatCount = Math.max(0, Math.round(Number(entry.repeatCount || 0)));
    if (typeof entry.repeatPrefix !== 'string') { entry.repeatPrefix = ''; }
    if (typeof entry.repeatSuffix !== 'string') { entry.repeatSuffix = ''; }
    if (!Array.isArray(entry.intervalWeekdays)) { entry.intervalWeekdays = []; }
    if (typeof entry.run !== 'string' || !entry.run.trim()) { entry.run = DEFAULT_TIMED_RUN; }
    const owner = parseTimerOwner(entry.owner);
    if (owner) { entry.owner = owner; } else { delete entry.owner; }
    for (const key of ['session', 'process', 'group'] as const) {
        if (typeof entry[key] !== 'string' || !entry[key]) { delete entry[key]; }
    }
    return entry;
}

/** The store file's content made whole; `undefined` (no file): an empty store with the timer on. */
export function normalizeTimedStore(raw: unknown, newId: () => string): TimedStoreData {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    return {
        timerActivated: r.timerActivated !== false,
        schedule: Array.isArray(r.schedule) ? r.schedule as TimerScheduleSlot[] : [],
        entries: Array.isArray(r.entries) ? (r.entries as Record<string, unknown>[]).filter((e) => e && typeof e === 'object').map((e) => normalizeTimedEntry(e, newId)) : [],
        groups: normalizeTimerGroups(r.groups),
    };
}

/** A new entry from `spec`: active when enabled, else paused; `run` defaults to `default`. */
export function createTimedEntry(spec: TimedRequestSpec, id: string): TimedRequest {
    return { ...spec, run: spec.run?.trim() || DEFAULT_TIMED_RUN, id, status: spec.enabled ? 'active' : 'paused' };
}

/**
 * Apply `patch` to `entry`. A completed entry stays as it is (`applied: false`); `enabled` sets the status
 * (`paused: true` when it switches the entry off, so the caller removes its waiting item).
 */
export function applyTimedPatch(entry: TimedRequest, patch: TimedRequestPatch): { applied: boolean; paused: boolean } {
    if (entry.status === 'completed') { return { applied: false, paused: false }; }
    Object.assign(entry, patch);
    for (const key of ['session', 'process', 'group'] as const) {
        if (key in patch && !patch[key]) { delete entry[key]; }
    }
    if ('run' in patch && !patch.run) { entry.run = DEFAULT_TIMED_RUN; }
    if (patch.enabled === undefined) { return { applied: true, paused: false }; }
    entry.status = patch.enabled ? 'active' : 'paused';
    return { applied: true, paused: !patch.enabled };
}

/** What a group may be set to. */
export interface TimerGroupPatch {
    system?: boolean;
    enabled?: boolean;
    owner?: TimerOwner;
}

/** Create group `name` or change it; answers it. A new group is on and no system group unless `patch` says so. */
export function putTimerGroup(groups: TimerGroup[], name: string, patch: TimerGroupPatch = {}): TimerGroup {
    let group = groups.find((g) => g.name === name);
    if (!group) {
        group = { name, system: false, enabled: true };
        groups.push(group);
    }
    if (patch.system !== undefined) { group.system = patch.system; }
    if (patch.enabled !== undefined) { group.enabled = patch.enabled; }
    if (patch.owner) { group.owner = patch.owner; }
    return group;
}

/** Remove group `name` with its entries; answers the ids of the entries removed and whether the group was there. */
export function removeTimerGroup(data: Pick<TimedStoreData, 'entries' | 'groups'>, name: string): { existed: boolean; removedEntries: string[] } {
    const removedEntries = data.entries.filter((e) => e.group === name).map((e) => e.id);
    const existed = data.groups.some((g) => g.name === name) || removedEntries.length > 0;
    data.entries = data.entries.filter((e) => e.group !== name);
    data.groups = data.groups.filter((g) => g.name !== name);
    return { existed, removedEntries };
}
