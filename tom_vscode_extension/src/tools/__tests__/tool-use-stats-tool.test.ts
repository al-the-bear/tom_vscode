/**
 * `tomAi_getToolUseStats` (peqa2, src/tools/tool-use-stats-tool.ts): the TOOL USE view's statistics for an agent.
 *
 *   TT-1 the arguments: period, quest, transport and tool filter; sortBy orders; limit cuts the tools (truncated with
 *        the count); slowest calls per tool (default 3, at most 20); an unknown period or sortBy is refused; no store
 *   TT-2 the tool: named, read-only, in the lists (categories, constants), described within the limit
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { withTiming } from './_timing.js';
import { TOOL_USE_STATS_DESCRIPTION, TOOL_USE_STATS_TOOL, getToolUseStatsImpl, type ToolUseStatsDeps } from '../tool-use-stats-tool.js';
import type { ToolUseRecord } from '../../utils/toolUseStats.js';

const NOW = Date.parse('2026-12-01T12:00:00Z');
const rec = (tool: string, ms: number, over: Partial<ToolUseRecord> = {}): ToolUseRecord => ({
    at: new Date(NOW - 60_000).toISOString(), tool, transport: 'agentSdk', quest: 'q1', window: 'w', ms, chars: 1, ok: true, ...over,
});
const RECORDS = [
    ...Array.from({ length: 25 }, (_, i) => rec('tomAi_readFile', i + 1)),
    rec('tomAi_runCommand', 5000, { transport: 'direct', ok: false, error: 'exit 1' }),
    rec('tomAi_listQueue', 2, { quest: 'q2', at: new Date(NOW - 2 * 86_400_000).toISOString() }),
];
const deps = (records: ToolUseRecord[] | null = RECORDS): ToolUseStatsDeps => ({ records: () => records ?? undefined, now: () => NOW });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = async (input: any, d = deps()): Promise<any> => JSON.parse(await withTiming('tomAi_getToolUseStats:typical', async () => getToolUseStatsImpl(d, input)));

describe('tomAi_getToolUseStats', () => {
    test('TUST-1: the arguments', async () => {
        const all = await call({});
        assert.equal(all.ok, true);
        assert.deepEqual(all.tools.map((t: { tool: string }) => t.tool), ['tomAi_runCommand', 'tomAi_readFile', 'tomAi_listQueue'], 'total time first');
        assert.equal(all.tools[1].slowest.length, 3, 'three slowest by default');
        assert.deepEqual([all.calls, all.errors], [27, 1]);
        assert.deepEqual((await call({ period: 'day' })).tools.map((t: { tool: string }) => t.tool), ['tomAi_runCommand', 'tomAi_readFile']);
        assert.deepEqual((await call({ quest: 'q2' })).tools.map((t: { tool: string }) => t.tool), ['tomAi_listQueue']);
        assert.deepEqual((await call({ transport: 'direct' })).tools.map((t: { tool: string }) => t.tool), ['tomAi_runCommand']);
        assert.equal((await call({ tool: 'tomAi_readFile' })).tools[0].count, 25);
        assert.deepEqual((await call({ sortBy: 'count' })).tools.map((t: { tool: string }) => t.tool)[0], 'tomAi_readFile');
        const cut = await call({ limit: 1, slowest: 50 });
        assert.deepEqual([cut.tools.length, cut.truncated, cut.toolCount, cut.tools[0].slowest.length], [1, true, 3, 1]);
        assert.equal((await call({ tool: 'tomAi_readFile', slowest: 50 })).tools[0].slowest.length, 20, 'at most 20');
        assert.deepEqual(await call({ period: 'year' }), { ok: false, error: '`period` must be one of hour, day, week, all.' });
        assert.match((await call({ sortBy: 'speed' })).error, /`sortBy` must be one of count, total, mean, median, max, errors, tool/);
        assert.deepEqual(await call({}, deps(null)), { ok: false, error: 'The tool-use store is not available in this window.' });
    });

    test('TUST-2: the tool', () => {
        assert.equal(TOOL_USE_STATS_TOOL.name, 'tomAi_getToolUseStats');
        assert.equal(TOOL_USE_STATS_TOOL.readOnly, true);
        assert.ok(TOOL_USE_STATS_DESCRIPTION.length <= 1250);
        const ext = path.join(__dirname, '..', '..', '..');
        const src = (rel: string): string => fs.readFileSync(path.join(ext, 'src', rel), 'utf8');
        assert.match(src('tools/tool-executors.ts'), /\n {4}TOOL_USE_STATS_TOOL,/);
        for (const file of ['utils/toolCategories.ts', 'utils/constants.ts']) { assert.match(src(file), /'tomAi_getToolUseStats'/, file); }
        assert.match(fs.readFileSync(path.join(ext, 'doc', 'llm_tools.md'), 'utf8'), /^\| `tomAi_getToolUseStats` \|/m, 'the llm_tools.md row');
    });
});
