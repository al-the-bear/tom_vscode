/**
 * Timed-request tools — `tomAi_addTimedRequest`,
 * `tomAi_listTimedRequests`, `tomAi_updateTimedRequest`,
 * `tomAi_removeTimedRequest`, `tomAi_setTimerEngineState`.
 *
 * Carved out of `chat-enhancement-tools.ts` for coverage entry #19.
 *
 * ## What this is NOT
 *
 *   - **NOT a cron scheduler.** There is no cron syntax. The two
 *     schedule modes are:
 *       - `interval`: fire every N minutes (minimum 1, no maximum).
 *       - `scheduled`: fire at specific HH:MM slots. Each slot is
 *         either daily (just `time`) or one-shot (`time` + `date` as
 *         `YYYY-MM-DD`). One-shot slots auto-remove themselves after
 *         firing.
 *   - **NOT a fast scheduler.** The engine polls every minute. A
 *     scheduled slot at 14:30:45 fires at the next minute boundary
 *     ≥ 14:30:45 — so usually 14:31, sometimes 14:30 if the engine
 *     poll runs in that second.
 *   - **NOT timezone-configurable.** All HH:MM slots are in the VS
 *     Code host's local timezone.
 *
 * ## Engine on/off semantics (THE TRAP)
 *
 * For an entry to fire, **TWO switches must both be on**:
 *
 *   1. **`timer.timerActivated`** (global engine kill switch) —
 *      controlled by `tomAi_setTimerEngineState`. When off, NO entries
 *      fire regardless of their individual `enabled` flag.
 *   2. **`entry.enabled`** (per-entry switch) — controlled by the
 *      `enabled` field on add/update. When off, that specific entry
 *      sleeps even if the engine is running.
 *
 * Toggling one without the other is the most common LLM mistake.
 * Every description now spells out both flags + their AND relationship.
 *
 * ## Missed-fire behaviour
 *
 *   - **`interval`**: the engine schedules the NEXT fire relative to
 *     the last actual fire. If you disable the entry mid-loop, the
 *     timer resets when you re-enable.
 *   - **`scheduled`**: missed slots (engine off, entry disabled, VS
 *     Code closed) do NOT catch up — the slot just didn't fire that
 *     day. The model should not rely on "exactly N fires per day"
 *     guarantees during periods of intermittent activity.
 *   - **Overlapping fires** (e.g. interval=1 but the entry's prompt
 *     takes 90 s to answer): the engine awaits each fire's answer
 *     before scheduling the next one.
 *     No parallel fires per entry.
 *
 * ## Targets, groups, other quests (collab_execution 02_cex3)
 *
 *   - An entry fires into `run` of its quest (default `default`), in `session` when given; `process` is recorded.
 *   - **Timer groups** (`group`): their own switch; a **system group** fires with the global switch off. A slot due
 *     while the target run is paused, or missed while the window was closed, is skipped (utils/timerGroups.ts).
 *   - **`quest`** on every tool: another quest's entries, through that quest's window when it is open, else in its
 *     store file (tools/timedQuestRouting.ts).
 */

import { SharedToolDefinition } from './shared-tool-registry';
import { TIMER_OWNER_KINDS, parseTimerOwner, type TimedSkipReason, type TimerGroup, type TimerOwner } from '../utils/timerGroups';

// ===========================================================================
// Shared shapes
// ===========================================================================

export type TimedScheduleMode = 'interval' | 'scheduled';
export type TimedEntryStatus = 'active' | 'paused' | 'completed';

export interface TimedScheduleSlot {
    /** HH:MM 24-hour. */
    time: string;
    /** Optional YYYY-MM-DD. When set, the slot fires once on that date and removes itself. */
    date?: string;
}

export interface TimedEntrySnapshot {
    id: string;
    status: TimedEntryStatus;
    /** `prompt` (absent) or a kind that queues no prompt (`repeated-todos`). */
    kind?: string;
    /** The lane of the quest it fires into. */
    run?: string;
    session?: string;
    process?: string;
    group?: string;
    owner?: TimerOwner;
    lastSkippedAt?: string;
    lastSkipReason?: TimedSkipReason;
    enabled: boolean;
    template?: string;
    originalText: string;
    scheduleMode: TimedScheduleMode;
    intervalMinutes?: number;
    scheduledTimes?: TimedScheduleSlot[];
    repeatCount?: number;
    repeatPrefix?: string;
    repeatSuffix?: string;
    sendMaximum?: number;
    lastSentAt?: string | number;
}

/** The target and group fields the add and update tools take. */
export interface TimedTargetFields {
    /** The run (lane) of the quest the prompt is queued in. Default `default`. */
    run?: string;
    session?: string;
    process?: string;
    /** The timer group; created when new. */
    group?: string;
}

export interface AddTimedEntryInput extends TimedTargetFields {
    /** Another quest's timed requests (tools/timedQuestRouting.ts). */
    quest?: string;
    text: string;
    template?: string;
    enabled?: boolean;
    /** Default `interval`. */
    scheduleMode?: TimedScheduleMode;
    /** For `interval` mode. Min 1, default 30. */
    intervalMinutes?: number;
    /** For `scheduled` mode. */
    scheduledTimes?: TimedScheduleSlot[];
    repeatCount?: number;
    repeatPrefix?: string;
    repeatSuffix?: string;
    sendMaximum?: number;
    /** With a new `group`: make it a system group. */
    groupSystem?: boolean;
    /** Who owns the entry and, with a new `group`, the group. */
    owner?: TimerOwner;
}

// ===========================================================================
// Narrow dep
// ===========================================================================

export interface TimerEngineAccess {
    entries(): TimedEntrySnapshot[];
    /** Global engine kill switch. */
    isTimerActivated(): boolean;
    setTimerActivated(v: boolean): void;
    getEntry(id: string): TimedEntrySnapshot | undefined;
    addEntry(spec: Omit<TimedEntrySnapshot, 'id' | 'status'>): TimedEntrySnapshot;
    updateEntry(id: string, patch: Partial<Omit<TimedEntrySnapshot, 'id'>>): TimedEntrySnapshot | undefined;
    removeEntry(id: string): boolean;
    /** The timer groups. */
    groups(): TimerGroup[];
    /** Create group `name` or change it. */
    setGroup(name: string, patch: { system?: boolean; enabled?: boolean; owner?: TimerOwner }): TimerGroup;
    /** Remove group `name` with its entries. */
    removeGroup(name: string): { existed: boolean; removedEntries: string[] };
    /** Routes a call naming another quest (tools/timedQuestRouting.ts); absent: `quest` is refused. */
    router?: TimedQuestRouter;
}

/** The timed-request tools, by the name a routed call carries. */
export type TimedToolName = 'add' | 'list' | 'update' | 'remove' | 'setState';

/** Carries a call naming another quest to that quest's timed requests. */
export interface TimedQuestRouter {
    /** This window's quest. */
    currentQuest(): string | undefined;
    /** Run `tool` with `input` (without `quest`) on `quest`'s timed requests; answers the tool's JSON. */
    run(quest: string, tool: TimedToolName, input: Record<string, unknown>): Promise<string>;
}

// ===========================================================================
// Helpers
// ===========================================================================

function ok<T extends object>(extra: T): string { return JSON.stringify({ ok: true, ...extra }); }
function err(message: string, extra: Record<string, unknown> = {}): string {
    return JSON.stringify({ ok: false, error: message, ...extra });
}

function validateScheduleSlot(slot: TimedScheduleSlot): string | null {
    if (!slot.time || !/^([01]\d|2[0-3]):[0-5]\d$/.test(slot.time)) {
        return `\`time\` must be 24-hour HH:MM (got "${slot.time}")`;
    }
    if (slot.date && !/^\d{4}-\d{2}-\d{2}$/.test(slot.date)) {
        return `\`date\` must be YYYY-MM-DD (got "${slot.date}")`;
    }
    return null;
}

/** A call naming another quest: answered by the router; this window's quest or none: undefined (run here). */
async function routeToQuest(access: TimerEngineAccess, tool: TimedToolName, input: object): Promise<string | undefined> {
    const raw = input as Record<string, unknown>;
    const quest = typeof raw.quest === 'string' ? raw.quest.trim() : '';
    if (!quest) { return undefined; }
    const router = access.router;
    if (router && router.currentQuest() === quest) { return undefined; }
    if (!router) { return err(`\`quest\` "${quest}" is not this window's quest, and no other quest can be reached from here.`); }
    const { quest: _quest, ...rest } = raw;
    return router.run(quest, tool, rest);
}

/** The target fields of `input` that are set, trimmed; `run` "" means `default`. */
function targetFields(input: TimedTargetFields): TimedTargetFields {
    const out: TimedTargetFields = {};
    for (const key of ['run', 'session', 'process', 'group'] as const) {
        if (typeof input[key] === 'string') { out[key] = input[key]!.trim(); }
    }
    return out;
}

function compactEntry(e: TimedEntrySnapshot): Record<string, unknown> {
    return {
        id: e.id,
        status: e.status,
        ...(e.kind && e.kind !== 'prompt' ? { kind: e.kind } : {}),
        run: e.run ?? 'default',
        ...(e.session ? { session: e.session } : {}),
        ...(e.process ? { process: e.process } : {}),
        ...(e.group ? { group: e.group } : {}),
        ...(e.owner ? { owner: e.owner } : {}),
        ...(e.lastSkippedAt ? { lastSkippedAt: e.lastSkippedAt, lastSkipReason: e.lastSkipReason } : {}),
        enabled: !!e.enabled,
        template: e.template,
        scheduleMode: e.scheduleMode,
        intervalMinutes: e.intervalMinutes ?? null,
        scheduledTimes: e.scheduledTimes ?? [],
        lastSentAt: e.lastSentAt ?? null,
        textPreview: String(e.originalText ?? '').slice(0, 160),
    };
}

// ===========================================================================
// tomAi_addTimedRequest
// ===========================================================================

export async function addTimedRequestImpl(access: TimerEngineAccess, input: AddTimedEntryInput): Promise<string> {
    try {
        const routed = await routeToQuest(access, 'add', input);
        if (routed !== undefined) { return routed; }
        if (!input.text || !input.text.trim()) {
            return err('`text` is required.');
        }
        const scheduleMode: TimedScheduleMode = input.scheduleMode ?? 'interval';
        if (scheduleMode === 'scheduled') {
            if (!input.scheduledTimes || input.scheduledTimes.length === 0) {
                return err('`scheduledTimes` is required when `scheduleMode: "scheduled"` (at least one HH:MM slot).');
            }
            for (const slot of input.scheduledTimes) {
                const slotErr = validateScheduleSlot(slot);
                if (slotErr) { return err(slotErr); }
            }
        }
        const owner = input.owner === undefined ? undefined : parseTimerOwner(input.owner);
        if (input.owner !== undefined && !owner) {
            return err(`\`owner\` must be \`{kind, id?}\` with kind one of ${TIMER_OWNER_KINDS.join(', ')}.`);
        }
        const target = targetFields(input);
        let group: TimerGroup | undefined;
        if (target.group) {
            const known = access.groups().some((g) => g.name === target.group);
            // A new group takes the system mark and the owner; an existing one keeps its own.
            group = access.setGroup(target.group, known ? {} : { system: input.groupSystem === true, ...(owner ? { owner } : {}) });
        }
        const entry = access.addEntry({
            ...target,
            ...(owner ? { owner } : {}),
            enabled: input.enabled ?? false,
            template: input.template ?? '(None)',
            originalText: input.text,
            scheduleMode,
            intervalMinutes: scheduleMode === 'interval' ? Math.max(1, input.intervalMinutes ?? 30) : undefined,
            scheduledTimes: scheduleMode === 'scheduled' ? input.scheduledTimes : [],
            repeatCount: input.repeatCount,
            repeatPrefix: input.repeatPrefix,
            repeatSuffix: input.repeatSuffix,
            sendMaximum: input.sendMaximum,
        });
        return ok({
            id: entry.id,
            status: entry.status,
            enabled: entry.enabled,
            run: entry.run ?? 'default',
            ...(group ? { group } : {}),
            scheduleMode: entry.scheduleMode,
            intervalMinutes: entry.intervalMinutes ?? null,
            scheduledTimes: entry.scheduledTimes ?? [],
            // Warn the model when the entry won't fire because the global engine is off (a system group's do).
            warning: entry.enabled && !access.isTimerActivated() && !group?.system
                ? 'Entry created with `enabled: true` but the global timer engine is OFF. Call `tomAi_setTimerEngineState` to enable.'
                : undefined,
        });
    } catch (e) {
        return err((e as Error).message);
    }
}

export const ADD_TIMED_REQUEST_DESCRIPTION =
    'Add a timed request entry. **NO cron syntax** — two `scheduleMode` ' +
    'options: `interval` (default, fires every N `intervalMinutes`, min 1, ' +
    'default 30) and `scheduled` (fires at specific `scheduledTimes` HH:MM ' +
    'slots in the host\'s local timezone). For `scheduled`, each slot is ' +
    '`{time: "HH:MM"}` for daily recurrence or `{time: "HH:MM", date: ' +
    '"YYYY-MM-DD"}` for **one-shot** firing (slot auto-removes after). ' +
    '**ENGINE-AND-ENTRY DUAL SWITCH (THE TRAP)**: for an entry to fire, ' +
    '**BOTH** `entry.enabled` (this field, default false) AND the global ' +
    '`timer.timerActivated` (controlled by `tomAi_setTimerEngineState`) must ' +
    'be true. Response surfaces a `warning` when you set `enabled: true` ' +
    'while the global engine is off. `repeatCount` and `sendMaximum` (auto-pause after N sends). ' +
    '**Target:** `run` (default `default`), `session`, `process`. **Group:** `group` with, when new, ' +
    '`groupSystem` (a system group fires with the global switch off; its own switch stops it) and ' +
    '`owner`. A slot due while the run is paused, or missed while the window was closed, is skipped. ' +
    '`quest`: another quest\'s entry.';

export const ADD_TIMED_REQUEST_TOOL: SharedToolDefinition<AddTimedEntryInput> = {
    name: 'tomAi_addTimedRequest',
    displayName: 'Add Timed Request',
    description: ADD_TIMED_REQUEST_DESCRIPTION,
    tags: ['timed', 'queue', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['text'],
        properties: {
            quest: { type: 'string', description: 'Another quest\'s timed requests: through its window when open, else its store file. Default: this window\'s quest.' },
            text: { type: 'string' },
            template: { type: 'string', description: 'A prompt template (tomAi_listPromptTemplates) the prompt is wrapped by each time the entry fires. Default none.' },
            enabled: { type: 'boolean', description: 'Per-entry switch. Default false. AND-ed with `timer.timerActivated`.' },
            run: { type: 'string', description: 'The run (lane) the prompt is queued in. Default `default`.' },
            session: { type: 'string', description: 'The named session it runs in. Default: the run\'s.' },
            process: { type: 'string', description: 'The process the prompt belongs to (recorded).' },
            group: { type: 'string', description: 'The timer group (created when new), e.g. `release/<product>@<version>`.' },
            groupSystem: { type: 'boolean', description: 'With a new `group`: a system group. Default false.' },
            owner: {
                type: 'object',
                required: ['kind'],
                description: 'Who owns it (and a new group): `{kind, id?}`.',
                properties: {
                    kind: { type: 'string', enum: [...TIMER_OWNER_KINDS] },
                    id: { type: 'string', description: 'e.g. `<product>@<version>` for `release`, a todo id for `todo`.' },
                },
            },
            scheduleMode: { type: 'string', enum: ['interval', 'scheduled'], description: 'Default `interval`.' },
            intervalMinutes: { type: 'number', description: 'For `interval` mode. Min 1, default 30.' },
            scheduledTimes: {
                type: 'array',
                description: 'For `scheduled` mode. Each slot: `{time: "HH:MM"}` (daily) or `{time, date: "YYYY-MM-DD"}` (one-shot).',
                items: {
                    type: 'object',
                    required: ['time'],
                    properties: {
                        time: { type: 'string', description: '24-hour HH:MM.' },
                        date: { type: 'string', description: 'Optional YYYY-MM-DD for one-shot.' },
                    },
                },
            },
            repeatCount: { type: 'number' },
            repeatPrefix: { type: 'string' },
            repeatSuffix: { type: 'string' },
            sendMaximum: { type: 'number', description: 'Auto-pause after N sends; 0 = no cap.' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// tomAi_listTimedRequests
// ===========================================================================

export interface ListTimedRequestsInput {
    quest?: string;
    includeCompleted?: boolean;
    /** Only the entries of this timer group. */
    group?: string;
}

export async function listTimedRequestsImpl(access: TimerEngineAccess, input: ListTimedRequestsInput): Promise<string> {
    try {
        const routed = await routeToQuest(access, 'list', input);
        if (routed !== undefined) { return routed; }
        const includeCompleted = !!input.includeCompleted;
        const all = access.entries();
        const group = typeof input.group === 'string' && input.group ? input.group : undefined;
        if (group && !access.groups().some((g) => g.name === group) && !all.some((e) => e.group === group)) {
            return err(`Timer group "${group}" not found.`, { groups: access.groups().map((g) => g.name) });
        }
        const entries = all
            .filter((e) => includeCompleted || e.status !== 'completed')
            .filter((e) => !group || e.group === group)
            .map(compactEntry);
        const groups = access.groups()
            .filter((g) => !group || g.name === group)
            .map((g) => ({ ...g, entryCount: all.filter((e) => e.group === g.name).length }));
        return JSON.stringify({
            ok: true,
            timerActivated: access.isTimerActivated(),
            totalCount: entries.length,
            groups,
            entries,
        }, null, 2);
    } catch (e) {
        return err((e as Error).message);
    }
}

export const LIST_TIMED_REQUESTS_DESCRIPTION =
    'List timed-request entries with status, enabled flag and schedule. ' +
    'Response opens with **`timerActivated`** (the global ' +
    'engine state) so you can tell at a glance whether any entries will ' +
    'actually fire — an enabled entry with `timerActivated: false` is ' +
    'effectively paused (unless its group is a system group). Default excludes `completed` entries; pass ' +
    '`includeCompleted: true` for the full history. Each entry shows its target (`run`, `session`, ' +
    '`process`), `group`, `owner` and its last skipped slot; `groups` lists the timer groups (switch, ' +
    'system mark, owner, entry count). `group` lists one group; `quest` another quest\'s entries.';

export const LIST_TIMED_REQUESTS_TOOL: SharedToolDefinition<ListTimedRequestsInput> = {
    name: 'tomAi_listTimedRequests',
    displayName: 'Timed List',
    description: LIST_TIMED_REQUESTS_DESCRIPTION,
    tags: ['timed', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            quest: { type: 'string', description: 'Another quest\'s timed requests: through its window when open, else its store file. Default: this window\'s quest.' },
            includeCompleted: { type: 'boolean' },
            group: { type: 'string', description: 'Only this timer group\'s entries.' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// tomAi_updateTimedRequest
// ===========================================================================

export interface UpdateTimedRequestInput {
    quest?: string;
    entryId: string;
    patch: TimedTargetFields & {
        enabled?: boolean;
        template?: string;
        originalText?: string;
        scheduleMode?: TimedScheduleMode;
        intervalMinutes?: number;
        scheduledTimes?: TimedScheduleSlot[];
        repeatCount?: number;
        repeatPrefix?: string;
        repeatSuffix?: string;
        sendMaximum?: number;
    };
}

export async function updateTimedRequestImpl(access: TimerEngineAccess, input: UpdateTimedRequestInput): Promise<string> {
    try {
        const routed = await routeToQuest(access, 'update', input);
        if (routed !== undefined) { return routed; }
        if (!input.entryId || !input.patch) {
            return err('`entryId` and `patch` are both required.');
        }
        if (input.patch.scheduledTimes) {
            for (const slot of input.patch.scheduledTimes) {
                const slotErr = validateScheduleSlot(slot);
                if (slotErr) { return err(slotErr); }
            }
        }
        const target = targetFields(input.patch);
        if (target.group) { access.setGroup(target.group, {}); }
        const updated = access.updateEntry(input.entryId, { ...input.patch, ...target });
        if (!updated) {
            return err(`Timed entry "${input.entryId}" not found. Use \`tomAi_listTimedRequests\` to see available ids.`);
        }
        return ok({
            id: updated.id,
            status: updated.status,
            enabled: updated.enabled,
            run: updated.run ?? 'default',
            ...(updated.group ? { group: updated.group } : {}),
            scheduleMode: updated.scheduleMode,
            warning: updated.enabled && !access.isTimerActivated() && !access.groups().some((g) => g.name === updated.group && g.system)
                ? 'Entry is enabled but the global timer engine is OFF. Call `tomAi_setTimerEngineState` to enable.'
                : undefined,
        });
    } catch (e) {
        return err((e as Error).message);
    }
}

export const UPDATE_TIMED_REQUEST_DESCRIPTION =
    'Patch fields on an existing timed entry. **Switching scheduleMode** ' +
    '(interval ↔ scheduled) is supported — clear `intervalMinutes` or ' +
    '`scheduledTimes` as appropriate when switching. HH:MM slots are ' +
    'validated against `^([01]\\d|2[0-3]):[0-5]\\d$`; date slots against ' +
    '`^\\d{4}-\\d{2}-\\d{2}$`. Setting `enabled: true` while the global ' +
    'engine is off surfaces the same warning as add. **Repeat and ' +
    'sendMaximum** fields are independent of the schedule and persist across ' +
    'mode switches. The target (`run`, `session`, `process`) and `group` can change too ("" clears ' +
    'one; `run` "" is `default`). `quest`: another quest\'s entry.';

export const UPDATE_TIMED_REQUEST_TOOL: SharedToolDefinition<UpdateTimedRequestInput> = {
    name: 'tomAi_updateTimedRequest',
    displayName: 'Timed Update Entry',
    description: UPDATE_TIMED_REQUEST_DESCRIPTION,
    tags: ['timed', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['entryId', 'patch'],
        properties: {
            quest: { type: 'string', description: 'Another quest\'s timed requests: through its window when open, else its store file. Default: this window\'s quest.' },
            entryId: { type: 'string' },
            patch: {
                type: 'object',
                properties: {
                    enabled: { type: 'boolean' },
                    run: { type: 'string', description: 'The run (lane) the prompt is queued in. Default `default`.' },
                    session: { type: 'string', description: 'The named session it runs in. Default: the run\'s.' },
                    process: { type: 'string', description: 'The process the prompt belongs to (recorded).' },
                    group: { type: 'string', description: 'The timer group (created when new), e.g. `release/<product>@<version>`.' },

                    template: { type: 'string', description: 'A prompt template (tomAi_listPromptTemplates) the prompt is wrapped by each time the entry fires. Default none.' },
                    originalText: { type: 'string' },
                    scheduleMode: { type: 'string', enum: ['interval', 'scheduled'] },
                    intervalMinutes: { type: 'number' },
                    scheduledTimes: {
                        type: 'array',
                        items: {
                            type: 'object',
                            required: ['time'],
                            properties: {
                                time: { type: 'string', description: '24-hour HH:MM.' },
                                date: { type: 'string', description: 'Optional YYYY-MM-DD for one-shot.' },
                            },
                        },
                    },
                    repeatCount: { type: 'number' },
                    repeatPrefix: { type: 'string' },
                    repeatSuffix: { type: 'string' },
                    sendMaximum: { type: 'number' },
                },
            },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// tomAi_removeTimedRequest
// ===========================================================================

export interface RemoveTimedRequestInput {
    quest?: string;
    entryId?: string;
    /** Remove this timer group with every entry of it. */
    group?: string;
}

export async function removeTimedRequestImpl(access: TimerEngineAccess, input: RemoveTimedRequestInput): Promise<string> {
    try {
        const routed = await routeToQuest(access, 'remove', input);
        if (routed !== undefined) { return routed; }
        if (input.group && input.entryId) { return err('Pass `entryId` or `group`, not both.'); }
        if (input.group) {
            const result = access.removeGroup(input.group);
            return ok({ deletedGroup: input.group, existed: result.existed, removedEntries: result.removedEntries });
        }
        if (!input.entryId) { return err('`entryId` (or `group`) is required.'); }
        const removed = access.removeEntry(input.entryId);
        return ok({ deletedId: input.entryId, existed: removed });
    } catch (e) {
        return err((e as Error).message);
    }
}

export const REMOVE_TIMED_REQUEST_DESCRIPTION =
    'Remove a timed entry by id. **Idempotent** — succeeds whether the entry ' +
    'existed or not (`existed` flag in the response says which). To temporarily ' +
    'pause an entry without removing it, set `enabled: false` via ' +
    '`tomAi_updateTimedRequest` instead. `group` instead of `entryId` removes a whole timer group with ' +
    'its entries (`removedEntries`). `quest`: another quest\'s.';

export const REMOVE_TIMED_REQUEST_TOOL: SharedToolDefinition<RemoveTimedRequestInput> = {
    name: 'tomAi_removeTimedRequest',
    displayName: 'Timed Remove Entry',
    description: REMOVE_TIMED_REQUEST_DESCRIPTION,
    tags: ['timed', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        properties: {
            quest: { type: 'string', description: 'Another quest\'s timed requests: through its window when open, else its store file. Default: this window\'s quest.' },
            entryId: { type: 'string' },
            group: { type: 'string', description: 'Remove this timer group with its entries, instead of one entry.' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// tomAi_setTimerEngineState
// ===========================================================================

export interface SetTimerEngineStateInput {
    quest?: string;
    activated: boolean;
    /** Switch this timer group's own switch instead of the global one. */
    group?: string;
}

export async function setTimerEngineStateImpl(access: TimerEngineAccess, input: SetTimerEngineStateInput): Promise<string> {
    try {
        const routed = await routeToQuest(access, 'setState', input);
        if (routed !== undefined) { return routed; }
        if (typeof input.activated !== 'boolean') {
            return err('`activated` (boolean) is required.');
        }
        if (input.group) {
            const before = access.groups().find((g) => g.name === input.group);
            if (!before) { return err(`Timer group "${input.group}" not found.`, { groups: access.groups().map((g) => g.name) }); }
            const group = access.setGroup(input.group, { enabled: input.activated });
            return ok({ group, wasPreviously: before.enabled, entries: access.entries().filter((e) => e.group === input.group).length });
        }
        const previous = access.isTimerActivated();
        access.setTimerActivated(input.activated);
        // Count enabled entries so the model can see how many will actually start firing.
        const enabledCount = access.entries().filter((e) => e.enabled).length;
        return ok({
            timerActivated: input.activated,
            wasPreviously: previous,
            enabledEntries: enabledCount,
            note: input.activated
                ? `${enabledCount} entry(ies) with enabled:true will now fire on their schedule.`
                : 'All entries paused. Re-enable to resume.',
        });
    } catch (e) {
        return err((e as Error).message);
    }
}

export const SET_TIMER_ENGINE_STATE_DESCRIPTION =
    'Toggle the **global timer engine** on or off. This is the kill switch ' +
    'that AND-gates every entry: with the engine off, no entries fire ' +
    'regardless of their per-entry `enabled` flag. Response surfaces ' +
    '`wasPreviously` (so idempotent calls are visible) and `enabledEntries` ' +
    '(count of entries that will resume firing when activated). To query ' +
    'the current state without changing it, use `tomAi_listTimedRequests` ' +
    'and read the `timerActivated` field at the top of the response. A system group\'s entries fire ' +
    'with it off. `group`: switch that timer group\'s own switch instead. `quest`: another quest\'s.';

export const SET_TIMER_ENGINE_STATE_TOOL: SharedToolDefinition<SetTimerEngineStateInput> = {
    name: 'tomAi_setTimerEngineState',
    displayName: 'Timed Set Engine State',
    description: SET_TIMER_ENGINE_STATE_DESCRIPTION,
    tags: ['timed', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['activated'],
        properties: {
            quest: { type: 'string', description: 'Another quest\'s timed requests: through its window when open, else its store file. Default: this window\'s quest.' },
            activated: { type: 'boolean' },
            group: { type: 'string', description: 'Switch this timer group\'s own switch instead of the global one.' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// Master list
// ===========================================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const TIMED_REQUEST_TOOLS: SharedToolDefinition<any>[] = [
    ADD_TIMED_REQUEST_TOOL,
    LIST_TIMED_REQUESTS_TOOL,
    UPDATE_TIMED_REQUEST_TOOL,
    REMOVE_TIMED_REQUEST_TOOL,
    SET_TIMER_ENGINE_STATE_TOOL,
];
