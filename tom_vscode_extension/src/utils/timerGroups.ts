/**
 * Timed requests with a target and timer groups (collab_execution 02_cex3; DP-201, pe BP-18). Pure.
 *
 * - **The target:** an entry fires into its quest's lane `run` (the window that holds the entry is the quest's
 *   window: each window's timer store holds only its own quest's entries), in the session `session` when given.
 * - **Timer groups:** an entry may belong to a group (`group`, a name such as `quest-keeper` or
 *   `release/<product>@<version>`). A group has its own switch (`enabled`), an owner (`{kind, id}`), and may be a
 *   **system group**: the groups the extension makes (the quest keeper's heartbeat, a release run's timers). A
 *   system group's entries fire regardless of the global switch `timer.timerActivated` and of the global time slots;
 *   its own switch stops them. Another group's entries need the global switch and their group's switch.
 * - **Slots that do not fire:** a slot due while the target run is paused is skipped (nothing is queued for later);
 *   a slot missed while the window was closed is skipped too; a slot due while the entry's previous item still waits
 *   is dropped. Each is recorded on the entry (`lastSkippedAt`, `lastSkipReason`) and counts as the entry's last
 *   slot (`lastSlotAt`), so the next slot comes on the entry's schedule.
 */

/** Who owns a timer group, and so who creates and removes it. */
export type TimerOwnerKind = 'user' | 'extension' | 'quest-keeper' | 'release' | 'todo';

export const TIMER_OWNER_KINDS: readonly TimerOwnerKind[] = ['user', 'extension', 'quest-keeper', 'release', 'todo'];

export interface TimerOwner {
    kind: TimerOwnerKind;
    /** What of that kind: a release (`<product>@<version>`), a todo id, a quest. */
    id?: string;
}

/** A timer group: its own switch, its owner and the system mark. */
export interface TimerGroup {
    name: string;
    /** A system group fires regardless of the global switch and the global time slots. */
    system: boolean;
    /** The group's own switch. */
    enabled: boolean;
    owner?: TimerOwner;
}

/** Why a due slot did not queue a prompt; `nothing new`: a heartbeat found nothing new since the last. */
export type TimedSkipReason = 'run paused' | 'missed' | 'in flight' | 'nothing new';

/** What an entry needs for the gate and the slot rule. */
export interface GatedEntry {
    enabled: boolean;
    status: string;
    group?: string;
}

/** The release run's timer group (part release coordination): `release/<product>@<version>`. */
export function releaseTimerGroupName(product: string, version: string): string {
    return `release/${product}@${version}`;
}

/** The product and version a release timer group names, or undefined. */
export function parseReleaseTimerGroupName(name: string): { product: string; version: string } | undefined {
    const m = /^release\/([^@/\s]+)@([^@/\s]+)$/.exec(name);
    return m ? { product: m[1], version: m[2] } : undefined;
}

/** Whether `value` is a timer owner; answers it normalized, or undefined. */
export function parseTimerOwner(value: unknown): TimerOwner | undefined {
    if (!value || typeof value !== 'object') { return undefined; }
    const v = value as Record<string, unknown>;
    if (typeof v.kind !== 'string' || !(TIMER_OWNER_KINDS as readonly string[]).includes(v.kind)) { return undefined; }
    return { kind: v.kind as TimerOwnerKind, ...(typeof v.id === 'string' && v.id ? { id: v.id } : {}) };
}

/** The groups as stored, normalized: a name each, once; unknown fields dropped. */
export function normalizeTimerGroups(raw: unknown): TimerGroup[] {
    if (!Array.isArray(raw)) { return []; }
    const out: TimerGroup[] = [];
    for (const g of raw) {
        if (!g || typeof g !== 'object') { continue; }
        const r = g as Record<string, unknown>;
        if (typeof r.name !== 'string' || !r.name.trim() || out.some((x) => x.name === r.name)) { continue; }
        const owner = parseTimerOwner(r.owner);
        out.push({ name: r.name, system: r.system === true, enabled: r.enabled !== false, ...(owner ? { owner } : {}) });
    }
    return out;
}

/** Whether an entry may fire now as far as the switches go: the entry's, its group's, the global one. */
export function timedEntryGate(
    entry: GatedEntry,
    ctx: { timerActivated: boolean; inGlobalSlot: boolean; groups: readonly TimerGroup[] },
): { fires: true } | { fires: false; reason: 'disabled' | 'group off' | 'timer off' | 'out of slot' } {
    if (!entry.enabled || entry.status !== 'active') { return { fires: false, reason: 'disabled' }; }
    const group = entry.group ? ctx.groups.find((g) => g.name === entry.group) : undefined;
    if (group && !group.enabled) { return { fires: false, reason: 'group off' }; }
    if (group?.system) { return { fires: true }; }
    if (!ctx.timerActivated) { return { fires: false, reason: 'timer off' }; }
    if (!ctx.inGlobalSlot) { return { fires: false, reason: 'out of slot' }; }
    return { fires: true };
}

/** What the slot rule reads of an interval entry. */
export interface IntervalEntry {
    intervalMinutes?: number;
    intervalWeekdays?: number[];
    lastSentAt?: string;
    lastSlotAt?: string;
}

/**
 * The interval slot due now: `none` (not due), `due` (fire it; `slotAt` the slot's time, recorded as the last slot)
 * or `missed` (the latest slot passed more than `graceMs` ago — the window was closed or asleep: skip it).
 * An entry that never had a slot is due at once. Slots skipped between the last one and the latest are not caught
 * up.
 */
export function intervalSlot(entry: IntervalEntry, now: Date, graceMs: number): { kind: 'none' } | { kind: 'due' | 'missed'; slotAt: Date } {
    const minutes = entry.intervalMinutes ?? 0;
    if (minutes < 1) { return { kind: 'none' }; }
    if (entry.intervalWeekdays?.length && !entry.intervalWeekdays.includes(now.getDay())) { return { kind: 'none' }; }
    const last = entry.lastSlotAt ?? entry.lastSentAt;
    if (!last) { return { kind: 'due', slotAt: now }; }
    const base = new Date(last).getTime();
    if (!Number.isFinite(base)) { return { kind: 'due', slotAt: now }; }
    const step = minutes * 60_000;
    const elapsed = now.getTime() - base;
    if (elapsed < step) { return { kind: 'none' }; }
    const slotAt = new Date(base + Math.floor(elapsed / step) * step);
    return { kind: now.getTime() - slotAt.getTime() > graceMs ? 'missed' : 'due', slotAt };
}

/** Whether two times fall in the same local minute. */
export function sameMinute(a: Date, b: Date): boolean {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
        && a.getHours() === b.getHours() && a.getMinutes() === b.getMinutes();
}

/** The entries of group `name`. */
export function entriesOfGroup<T extends { group?: string }>(entries: readonly T[], name: string): T[] {
    return entries.filter((e) => e.group === name);
}
