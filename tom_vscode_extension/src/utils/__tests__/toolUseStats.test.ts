/**
 * Tool-use statistics (peqa2, src/utils/toolUseStats.ts): the pure aggregation behind the TOOL USE view and
 * tomAi_getToolUseStats.
 *
 *   TU-1 per tool: count, total, mean, median (odd and even), maximum, errors, last call, the slowest calls slowest
 *        first with time, quest, transport and the error; the totals over every tool
 *   TU-2 the filters: period (hour, day, week, all), quest, transport, tool; the quests and transports offered come
 *        from every record; oldest / newest and the stored count ignore the filter
 *   TU-3 the order: total (default), count, mean, median, max, errors most first, the tool name A first; ties by name
 *   TU-4 an untrusted filter is normalised (unknown period → all, blanks dropped)
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { aggregateToolUse, filterToolUse, normaliseToolUseFilter, sortToolStats, type ToolUseRecord } from '../toolUseStats.js';

const NOW = Date.parse('2026-12-01T12:00:00Z');
const ago = (ms: number): string => new Date(NOW - ms).toISOString();
const rec = (tool: string, ms: number, over: Partial<ToolUseRecord> = {}): ToolUseRecord => ({
    at: ago(60_000), tool, transport: 'agentSdk', quest: 'q1', window: 'w1', ms, chars: 10, ok: true, ...over,
});
const RECORDS: ToolUseRecord[] = [
    rec('tomAi_readFile', 10),
    rec('tomAi_readFile', 30, { at: ago(30 * 60_000) }),
    rec('tomAi_readFile', 20, { at: ago(2 * 3_600_000), quest: 'q2' }),
    rec('tomAi_runCommand', 4000, { at: ago(3 * 86_400_000), transport: 'direct', ok: false, error: 'exit 1' }),
    rec('tomAi_runCommand', 1000, { at: ago(10 * 86_400_000) }),
    rec('tomAi_listQueue', 5, { at: ago(5 * 60_000), transport: 'mcp' }),
    rec('tomAi_listQueue', 7, { at: ago(6 * 60_000), transport: 'mcp' }),
];

describe('tool-use statistics', () => {
    test('TU-1: per tool', () => {
        const s = aggregateToolUse(RECORDS, { period: 'all' }, NOW, { slowest: 2 });
        const read = s.tools.find((t) => t.tool === 'tomAi_readFile')!;
        assert.deepEqual([read.count, read.totalMs, read.meanMs, read.medianMs, read.maxMs, read.errors], [3, 60, 20, 20, 30, 0]);
        assert.deepEqual(read.slowest.map((c) => [c.ms, c.quest]), [[30, 'q1'], [20, 'q2']], 'slowest first, at most 2');
        assert.equal(read.lastAt, ago(60_000));
        const run = s.tools.find((t) => t.tool === 'tomAi_runCommand')!;
        assert.deepEqual([run.count, run.totalMs, run.meanMs, run.medianMs, run.maxMs, run.errors], [2, 5000, 2500, 2500, 4000, 1], 'median of two: their mean');
        assert.deepEqual(run.slowest[0], { at: ago(3 * 86_400_000), ms: 4000, quest: 'q1', transport: 'direct', window: 'w1', ok: false, chars: 10, error: 'exit 1' });
        assert.deepEqual([s.calls, s.totalMs, s.errors, s.stored], [7, 5072, 1, 7]);
        assert.deepEqual(aggregateToolUse([], { period: 'all' }, NOW), { filter: { period: 'all' }, calls: 0, totalMs: 0, errors: 0, tools: [], quests: [], transports: [], stored: 0 });
    });

    test('TU-2: the filters', () => {
        const names = (f: Parameters<typeof filterToolUse>[1]): number => filterToolUse(RECORDS, f, NOW).length;
        assert.equal(names({ period: 'hour' }), 4, 'the last hour');
        assert.equal(names({ period: 'day' }), 5);
        assert.equal(names({ period: 'week' }), 6);
        assert.equal(names({ period: 'all' }), 7);
        assert.equal(names({ period: 'all', quest: 'q2' }), 1);
        assert.equal(names({ period: 'all', transport: 'mcp' }), 2);
        assert.equal(names({ period: 'all', tool: 'tomAi_runCommand' }), 2);
        const s = aggregateToolUse(RECORDS, { period: 'hour', transport: 'mcp' }, NOW);
        assert.deepEqual(s.tools.map((t) => t.tool), ['tomAi_listQueue']);
        assert.deepEqual(s.quests, ['q1', 'q2'], 'offered from every record');
        assert.deepEqual(s.transports, ['agentSdk', 'direct', 'mcp']);
        assert.deepEqual([s.oldest, s.newest, s.stored], [ago(10 * 86_400_000), ago(60_000), 7]);
    });

    test('TU-3: the order', () => {
        const tools = aggregateToolUse(RECORDS, { period: 'all' }, NOW).tools;
        assert.deepEqual(tools.map((t) => t.tool), ['tomAi_runCommand', 'tomAi_readFile', 'tomAi_listQueue'], 'total time by default');
        assert.deepEqual(sortToolStats(tools, 'count').map((t) => t.tool), ['tomAi_readFile', 'tomAi_listQueue', 'tomAi_runCommand']);
        assert.deepEqual(sortToolStats(tools, 'mean').map((t) => t.tool), ['tomAi_runCommand', 'tomAi_readFile', 'tomAi_listQueue']);
        assert.deepEqual(sortToolStats(tools, 'errors').map((t) => t.tool), ['tomAi_runCommand', 'tomAi_listQueue', 'tomAi_readFile'], 'ties by name');
        assert.deepEqual(sortToolStats(tools, 'tool').map((t) => t.tool), ['tomAi_listQueue', 'tomAi_readFile', 'tomAi_runCommand']);
        assert.deepEqual(sortToolStats(tools, 'count', false).map((t) => t.tool), ['tomAi_listQueue', 'tomAi_runCommand', 'tomAi_readFile']);
    });

    test('TU-4: an untrusted filter', () => {
        assert.deepEqual(normaliseToolUseFilter({ period: 'year', quest: ' ', transport: 'mcp', tool: 7 }), { period: 'all', transport: 'mcp' });
        assert.deepEqual(normaliseToolUseFilter(undefined), { period: 'all' });
        assert.deepEqual(normaliseToolUseFilter({ period: 'day', quest: 'q1' }), { period: 'day', quest: 'q1' });
    });
});
