/**
 * `tomAi_getToolUseStats` (peqa2): the TOOL USE view's statistics for an
 * agent — per tool the calls, total / mean / median / maximum duration, errors
 * and the slowest calls, from the machine's tool-use store
 * (services/toolUseStore.ts, utils/toolUseStats.ts). Read-only.
 *
 * vscode-free: the records come in as {@link ToolUseStatsDeps}.
 */

import type { SharedToolDefinition } from './shared-tool-registry';
import { readToolUseRecords, toolUseStoreFile } from '../services/toolUseStore';
import {
    TOOL_STATS_SORT_KEYS, TOOL_USE_PERIODS, aggregateToolUse, normaliseToolUseFilter,
    type ToolStatsSortKey, type ToolUseRecord,
} from '../utils/toolUseStats';

export interface ToolUseStatsInput {
    period?: string;
    quest?: string;
    transport?: string;
    tool?: string;
    sortBy?: string;
    limit?: number;
    slowest?: number;
}

export interface ToolUseStatsDeps {
    /** The store's records; undefined when the store is not configured. */
    records(): ToolUseRecord[] | undefined;
    now(): number;
}

export const LIVE_TOOL_USE_STATS_DEPS: ToolUseStatsDeps = {
    records: () => { const f = toolUseStoreFile(); return f ? readToolUseRecords(f) : undefined; },
    now: () => Date.now(),
};

const err = (error: string): string => JSON.stringify({ ok: false, error });

/** The statistics for `input`, as JSON. */
export function getToolUseStatsImpl(deps: ToolUseStatsDeps, input: ToolUseStatsInput = {}): string {
    if (input.period !== undefined && !TOOL_USE_PERIODS.includes(input.period as never)) {
        return err(`\`period\` must be one of ${TOOL_USE_PERIODS.join(', ')}.`);
    }
    if (input.sortBy !== undefined && !TOOL_STATS_SORT_KEYS.includes(input.sortBy as never)) {
        return err(`\`sortBy\` must be one of ${TOOL_STATS_SORT_KEYS.join(', ')}.`);
    }
    const records = deps.records();
    if (!records) { return err('The tool-use store is not available in this window.'); }
    const limit = typeof input.limit === 'number' && input.limit > 0 ? Math.floor(input.limit) : 30;
    const slowest = typeof input.slowest === 'number' && input.slowest >= 0 ? Math.min(20, Math.floor(input.slowest)) : 3;
    const summary = aggregateToolUse(records, normaliseToolUseFilter(input), deps.now(), { slowest, sortBy: (input.sortBy as ToolStatsSortKey | undefined) ?? 'total' });
    return JSON.stringify({
        ok: true,
        ...summary,
        tools: summary.tools.slice(0, limit),
        ...(summary.tools.length > limit ? { truncated: true, toolCount: summary.tools.length } : {}),
    });
}

export const TOOL_USE_STATS_DESCRIPTION =
    'How the tools were used on this machine (every window, every transport): per tool the calls, total / mean / median / '
    + 'maximum duration (ms), errors, and its slowest calls with time, quest and transport. The same as the TOOL USE view of '
    + '@TOM VSC. Filters: `period` (hour, day, week, all; default all), `quest`, `transport` (direct, agentSdk, mcp, vscodeLm, '
    + 'localLlm), `tool`. `sortBy` count, total (default), mean, median, max, errors, tool; `limit` tools (default 30); '
    + '`slowest` calls per tool (default 3, at most 20). The store keeps the last 30 days, at most 100,000 calls. Read-only.';

export const TOOL_USE_STATS_TOOL: SharedToolDefinition<ToolUseStatsInput> = {
    name: 'tomAi_getToolUseStats',
    displayName: 'Get Tool Use Statistics',
    description: TOOL_USE_STATS_DESCRIPTION,
    tags: ['tools', 'statistics', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            period: { type: 'string', enum: [...TOOL_USE_PERIODS], description: 'The last hour, day, week, or all (default).' },
            quest: { type: 'string', description: 'Only calls of this quest.' },
            transport: { type: 'string', description: 'Only calls on this transport (direct, agentSdk, mcp, vscodeLm, localLlm).' },
            tool: { type: 'string', description: 'Only this tool.' },
            sortBy: { type: 'string', enum: [...TOOL_STATS_SORT_KEYS], description: 'The order of the tools: total time (default), count, mean, median, max, errors, tool name.' },
            limit: { type: 'number', description: 'At most this many tools. Default 30.' },
            slowest: { type: 'number', description: 'The slowest calls listed per tool. Default 3, at most 20.' },
        },
    },
    execute: async (input) => getToolUseStatsImpl(LIVE_TOOL_USE_STATS_DEPS, input),
};
