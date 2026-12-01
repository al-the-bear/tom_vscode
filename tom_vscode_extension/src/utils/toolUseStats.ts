/**
 * Tool-use statistics (peqa2): the per-call records of the machine's tool-use
 * store (services/toolUseStore.ts) aggregated per tool — how often each tool
 * was called, how long it took (total, mean, median, maximum), how often it
 * failed, and its slowest calls — so slow tools can be found and optimised.
 * The TOOL USE view of @TOM VSC and the tool tomAi_getToolUseStats show the
 * same aggregation.
 *
 * vscode-free and pure.
 */

/** One recorded tool call, as the store keeps it (compact keys: one JSON line each). */
export interface ToolUseRecord {
    /** ISO time the call ended. */
    at: string;
    tool: string;
    /** direct / vscodeLm / localLlm / agentSdk / mcp. */
    transport: string;
    /** The window's quest ('' without one). */
    quest: string;
    /** The window that ran it. */
    window: string;
    /** How long it took, ms. */
    ms: number;
    /** Length of the result text. */
    chars: number;
    ok: boolean;
    /** The first line of the error, when it failed. */
    error?: string;
}

export type ToolUsePeriod = 'hour' | 'day' | 'week' | 'all';
export const TOOL_USE_PERIODS: readonly ToolUsePeriod[] = ['hour', 'day', 'week', 'all'];

const PERIOD_MS: Record<Exclude<ToolUsePeriod, 'all'>, number> = { hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000 };

/** What the statistics are computed over. */
export interface ToolUseFilter {
    period: ToolUsePeriod;
    /** Only calls of this quest ('' or undefined: every quest). */
    quest?: string;
    /** Only calls on this transport. */
    transport?: string;
    /** Only this tool. */
    tool?: string;
}

/** A filter from untrusted input (the view, the tool); anything unknown is the default (all, no narrowing). */
export function normaliseToolUseFilter(raw: unknown): ToolUseFilter {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const period = TOOL_USE_PERIODS.includes(r.period as ToolUsePeriod) ? r.period as ToolUsePeriod : 'all';
    const quest = str(r.quest);
    const transport = str(r.transport);
    const tool = str(r.tool);
    return { period, ...(quest ? { quest } : {}), ...(transport ? { transport } : {}), ...(tool ? { tool } : {}) };
}

/** The records the filter keeps. */
export function filterToolUse(records: readonly ToolUseRecord[], filter: ToolUseFilter, now: number): ToolUseRecord[] {
    const since = filter.period === 'all' ? -Infinity : now - PERIOD_MS[filter.period];
    return records.filter((r) => {
        const t = Date.parse(r.at);
        if (!(t >= since)) { return false; }
        if (filter.quest && r.quest !== filter.quest) { return false; }
        if (filter.transport && r.transport !== filter.transport) { return false; }
        if (filter.tool && r.tool !== filter.tool) { return false; }
        return true;
    });
}

/** One slow call, as the statistics list it. */
export interface ToolUseCall {
    at: string;
    ms: number;
    quest: string;
    transport: string;
    window: string;
    ok: boolean;
    chars: number;
    error?: string;
}

/** A tool's statistics. */
export interface ToolStats {
    tool: string;
    count: number;
    totalMs: number;
    meanMs: number;
    medianMs: number;
    maxMs: number;
    errors: number;
    /** When it was last called. */
    lastAt: string;
    /** Its slowest calls, slowest first. */
    slowest: ToolUseCall[];
}

export type ToolStatsSortKey = 'count' | 'total' | 'mean' | 'median' | 'max' | 'errors' | 'tool';
export const TOOL_STATS_SORT_KEYS: readonly ToolStatsSortKey[] = ['count', 'total', 'mean', 'median', 'max', 'errors', 'tool'];

/** The aggregation the view and the tool show. */
export interface ToolUseSummary {
    filter: ToolUseFilter;
    /** All calls the filter keeps. */
    calls: number;
    totalMs: number;
    errors: number;
    /** Per tool, sorted (default: total time, most first). */
    tools: ToolStats[];
    /** The quests and transports the records have (for the filters' choices). */
    quests: string[];
    transports: string[];
    /** The oldest and newest record the store holds (any filter). */
    oldest?: string;
    newest?: string;
    /** How many records the store holds. */
    stored: number;
}

function median(sorted: readonly number[]): number {
    if (!sorted.length) { return 0; }
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const round = (n: number): number => Math.round(n * 10) / 10;

/** Sort tool statistics by `key` (`desc` most first; the tool name ascending breaks ties). */
export function sortToolStats(list: readonly ToolStats[], key: ToolStatsSortKey = 'total', desc = key !== 'tool'): ToolStats[] {
    const value = (s: ToolStats): number | string => {
        switch (key) {
            case 'count': return s.count;
            case 'mean': return s.meanMs;
            case 'median': return s.medianMs;
            case 'max': return s.maxMs;
            case 'errors': return s.errors;
            case 'tool': return s.tool;
            default: return s.totalMs;
        }
    };
    return [...list].sort((a, b) => {
        const va = value(a);
        const vb = value(b);
        const c = typeof va === 'string' ? va.localeCompare(vb as string) : (va as number) - (vb as number);
        return (desc ? -c : c) || a.tool.localeCompare(b.tool);
    });
}

/**
 * The statistics of `records` for `filter` at time `now`: per tool the count,
 * total / mean / median / maximum duration, errors and its `slowest` slowest
 * calls, sorted by `sortBy`.
 */
export function aggregateToolUse(
    records: readonly ToolUseRecord[],
    filter: ToolUseFilter,
    now: number,
    opts: { slowest?: number; sortBy?: ToolStatsSortKey; desc?: boolean } = {},
): ToolUseSummary {
    const kept = filterToolUse(records, filter, now);
    const byTool = new Map<string, ToolUseRecord[]>();
    for (const r of kept) {
        const list = byTool.get(r.tool);
        if (list) { list.push(r); } else { byTool.set(r.tool, [r]); }
    }
    const slowestN = Math.max(0, Math.floor(opts.slowest ?? 5));
    const tools: ToolStats[] = [...byTool.entries()].map(([tool, calls]) => {
        const durations = calls.map((c) => c.ms).sort((a, b) => a - b);
        const totalMs = durations.reduce((n, d) => n + d, 0);
        const slowest = [...calls].sort((a, b) => b.ms - a.ms || b.at.localeCompare(a.at)).slice(0, slowestN).map((c) => ({
            at: c.at, ms: c.ms, quest: c.quest, transport: c.transport, window: c.window, ok: c.ok, chars: c.chars, ...(c.error ? { error: c.error } : {}),
        }));
        return {
            tool,
            count: calls.length,
            totalMs: round(totalMs),
            meanMs: round(totalMs / calls.length),
            medianMs: round(median(durations)),
            maxMs: round(durations[durations.length - 1]),
            errors: calls.filter((c) => !c.ok).length,
            lastAt: calls.reduce((m, c) => (c.at > m ? c.at : m), calls[0].at),
            slowest,
        };
    });
    const ats = records.map((r) => r.at).sort();
    return {
        filter,
        calls: kept.length,
        totalMs: round(kept.reduce((n, r) => n + r.ms, 0)),
        errors: kept.filter((r) => !r.ok).length,
        tools: sortToolStats(tools, opts.sortBy ?? 'total', opts.desc),
        quests: [...new Set(records.map((r) => r.quest).filter((q) => q))].sort(),
        transports: [...new Set(records.map((r) => r.transport).filter((t) => t))].sort(),
        ...(ats.length ? { oldest: ats[0], newest: ats[ats.length - 1] } : {}),
        stored: records.length,
    };
}
