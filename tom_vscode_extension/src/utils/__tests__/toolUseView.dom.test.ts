/**
 * @TOM VSC › TOOL USE (peqa2): the page (media/toolUse/main.js) in a JSDOM, and the host
 * (src/handlers/toolUseView-handler.ts) with the vscode stub.
 *
 *   TV-1 the table: one row per tool with calls, total, mean, median, max and errors (durations as ms / s / min),
 *        sorted by total time; a header click sorts by that column (again: the other way, the name A first); a row
 *        opens its slowest calls (time, duration, quest, transport, result, outcome) and closes again; the summary
 *        line; nothing recorded / nothing matching
 *   TV-2 the bar: period, quest and transport selects post `filter`; Refresh and Reset post their messages
 *   TV-3 the host: the state is the aggregation of the store for the stored filter (kept per machine); a filter
 *        message stores it; Reset asks and clears only when confirmed
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { ToolUseViewProvider, TOOL_USE_FILTER_KEY, type ToolUseViewDeps } from '../../handlers/toolUseView-handler.js';
import { aggregateToolUse, type ToolUseRecord } from '../toolUseStats.js';

const ROOT = join(__dirname, '..', '..', '..');
const media = (file: string): string => readFileSync(join(ROOT, 'media', 'toolUse', file), 'utf8');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const NOW = Date.parse('2026-12-01T12:00:00Z');
const rec = (tool: string, ms: number, over: Partial<ToolUseRecord> = {}): ToolUseRecord => ({
    at: new Date(NOW - 60_000).toISOString(), tool, transport: 'agentSdk', quest: 'q1', window: 'w', ms, chars: 7, ok: true, ...over,
});
const RECORDS = [
    rec('tomAi_readFile', 10), rec('tomAi_readFile', 30), rec('tomAi_readFile', 20, { quest: 'q2' }),
    rec('tomAi_runCommand', 4000, { transport: 'direct', ok: false, error: 'exit <1>' }), rec('tomAi_runCommand', 65_000),
    rec('tomAi_listQueue', 5, { transport: 'mcp' }),
];

function page(t: { after(fn: () => void): void }) {
    const html = media('index.html');
    const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('<script'));
    const dom = new JSDOM(`<body>${body}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))) });
    w.__INIT__ = {};
    w.eval(media('main.js'));
    const send = (state: Win): void => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', available: true, ...state } })); };
    const rows = (): string[][] => [...w.document.querySelectorAll('#table tr.tool-row')].map((r: Win) => [...r.querySelectorAll('td')].map((c: Win) => c.textContent));
    return { w, doc: w.document as Win, posted, send, rows };
}

describe('TOOL USE', () => {
    test('TV-1: the table', (t) => {
        const p = page(t);
        assert.deepEqual(p.posted.shift(), { type: 'ready' });
        p.send(aggregateToolUse([], { period: 'all' }, NOW));
        assert.match(p.doc.getElementById('table').textContent, /No tool calls recorded yet/);
        p.send(aggregateToolUse(RECORDS, { period: 'all' }, NOW, { slowest: 10 }));
        assert.deepEqual(p.rows(), [
            ['runCommand', '2', '1.1 min', '34.5 s', '34.5 s', '1.1 min', '1'],
            ['readFile', '3', '60 ms', '20 ms', '20 ms', '30 ms', '0'],
            ['listQueue', '1', '5 ms', '5 ms', '5 ms', '5 ms', '0'],
        ], 'by total time');
        assert.match(p.doc.getElementById('summary').textContent, /^6 calls · 1\.2 min · 1 error · 3 tools \(recorded since .*, 6 kept\)$/);
        const header = (label: string): Win => [...p.doc.querySelectorAll('#table th')].find((h: Win) => h.textContent.startsWith(label));
        header('Calls').click();
        assert.deepEqual(p.rows().map((r) => r[0]), ['readFile', 'runCommand', 'listQueue'], 'most calls first');
        assert.match(header('Calls').textContent, /▾/);
        header('Calls').click();
        assert.equal(p.rows()[2][0], 'readFile', 'again: fewest first');
        header('Mean').click();
        assert.deepEqual(p.rows().map((r) => r[0]), ['runCommand', 'readFile', 'listQueue']);
        header('Tool').click();
        assert.deepEqual(p.rows().map((r) => r[0]), ['listQueue', 'readFile', 'runCommand'], 'the name, A first');
        // A row opens its slowest calls; the order stays across a refresh.
        p.doc.querySelector('tr[data-tool="tomAi_runCommand"]').click();
        const slow = (): Win[] => [...p.doc.querySelectorAll('tr[data-slowest="tomAi_runCommand"] table.slowest tr')].slice(1);
        assert.equal(slow().length, 2);
        assert.deepEqual([...slow()[0].querySelectorAll('td')].map((c: Win) => c.textContent).slice(1), ['1.1 min', 'q1', 'agentSdk', '7 chars', 'ok']);
        assert.deepEqual([...slow()[1].querySelectorAll('td')].map((c: Win) => c.textContent).slice(1), ['4.00 s', 'q1', 'direct', '7 chars', 'exit <1>']);
        p.send(aggregateToolUse(RECORDS, { period: 'all' }, NOW, { slowest: 10 }));
        assert.equal(slow().length, 2, 'still open after a refresh');
        assert.deepEqual(p.rows().map((r) => r[0]), ['listQueue', 'readFile', 'runCommand'], 'the order kept');
        p.doc.querySelector('tr[data-tool="tomAi_runCommand"]').click();
        assert.equal(slow().length, 0, 'closed again');
        p.send(aggregateToolUse(RECORDS, { period: 'all', quest: 'nope' }, NOW));
        assert.match(p.doc.getElementById('table').textContent, /No tool calls match the filter/);
    });

    test('TV-2: the bar', (t) => {
        const p = page(t);
        p.send(aggregateToolUse(RECORDS, { period: 'day', transport: 'mcp' }, NOW));
        const sel = (id: string): Win => p.doc.getElementById(id);
        assert.deepEqual([sel('period').value, sel('quest').value, sel('transport').value], ['day', '', 'mcp']);
        assert.deepEqual([...sel('quest').options].map((o: Win) => o.value), ['', 'q1', 'q2']);
        assert.deepEqual([...sel('transport').options].map((o: Win) => o.value), ['', 'agentSdk', 'direct', 'mcp']);
        sel('quest').value = 'q2';
        sel('quest').dispatchEvent(new p.w.Event('change', { bubbles: true }));
        assert.deepEqual(p.posted.pop(), { type: 'filter', filter: { period: 'day', quest: 'q2', transport: 'mcp' } });
        p.doc.querySelector('[data-action="refresh"]').click();
        assert.deepEqual(p.posted.pop(), { type: 'refresh' });
        p.doc.querySelector('[data-action="reset"]').click();
        assert.deepEqual(p.posted.pop(), { type: 'reset' });
    });

    test('TV-3: the host', async () => {
        const store: Record<string, unknown> = {};
        const context = { extensionUri: { fsPath: ROOT }, globalState: { get: (k: string) => store[k], update: async (k: string, v: unknown) => { store[k] = v; } }, subscriptions: [] };
        let records = [...RECORDS];
        let answer = false;
        const asked: string[] = [];
        const deps: ToolUseViewDeps = {
            file: () => '/store/calls.jsonl',
            read: () => records,
            clear: () => { records = []; },
            confirm: async (message) => { asked.push(message); return answer; },
            now: () => NOW,
        };
        const provider = new ToolUseViewProvider(context as never, deps);
        const posted: Win[] = [];
        // A minimal visible view.
        (provider as Win).view = { visible: true, webview: { postMessage: async (m: Win) => { posted.push(m); return true; } } };
        await provider.handle({ type: 'ready' });
        assert.deepEqual([posted[0].type, posted[0].calls, posted[0].available, posted[0].filter], ['state', 6, true, { period: 'all' }]);
        await provider.handle({ type: 'filter', filter: { period: 'hour', transport: 'mcp', quest: '' } });
        assert.deepEqual(store[TOOL_USE_FILTER_KEY], { period: 'hour', transport: 'mcp' }, 'kept per machine');
        assert.deepEqual(posted.at(-1).tools.map((x: Win) => x.tool), ['tomAi_listQueue']);
        await provider.handle({ type: 'reset' });
        assert.match(asked[0], /^Clear the tool-use statistics \(6 recorded calls\)\?$/);
        assert.equal(records.length, 6, 'not confirmed: kept');
        answer = true;
        await provider.handle({ type: 'reset' });
        assert.equal(records.length, 0, 'cleared');
        assert.equal(posted.at(-1).calls, 0);
    });
});
