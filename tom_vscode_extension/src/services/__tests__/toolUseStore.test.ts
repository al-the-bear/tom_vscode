/**
 * The machine's tool-use store (peqa2, src/services/toolUseStore.ts) and its feed from the Tom Tool Log
 * (src/utils/toolCallLog.ts).
 *
 *   TS-1 a logged call is recorded: tool, transport, the window's quest (none for `default`) and id, end time,
 *        duration, result size, ok or the error's first line; nothing without a configured store; a failing store
 *        never fails the call
 *   TS-2 the bound: none older than 30 days, at most the newest N; the trim runs every N appends and past the byte
 *        cap, and at activation (`trimToolUseStore`); unreadable lines are left out; clear empties the store
 *   TS-3 the shared append: several processes appending at once under the lock lose no record and cut no line
 */

import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { fork } from 'child_process';

import {
    appendToolUseRecords, boundToolUse, clearToolUseStore, configureToolUseStore, readToolUseRecords, recordToolCall, toolUseRecordOf, trimToolUseStore,
} from '../toolUseStore.js';
import { logToolCall, setToolCallRecorder } from '../../utils/toolCallLog.js';
import type { ToolUseRecord } from '../../utils/toolUseStats.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261201_peqa2_store-')));
after(() => { configureToolUseStore(undefined, undefined); setToolCallRecorder(undefined); fs.rmSync(SANDBOX, { recursive: true, force: true }); });
let n = 0;
const file = (): string => path.join(SANDBOX, `s${++n}`, 'calls.jsonl');
const NOW = Date.parse('2026-12-01T12:00:00Z');
const rec = (i: number, ageDays = 0): ToolUseRecord => ({
    at: new Date(NOW - ageDays * 86_400_000 + i).toISOString(), tool: `t${i}`, transport: 'direct', quest: 'q', window: 'w', ms: i, chars: 1, ok: true,
});

describe('the tool-use store', () => {
    test('TUS-1: a logged call is recorded', () => {
        const f = file();
        let quest = 'vscode_extension';
        configureToolUseStore(f, { windowId: 'w-1', quest: () => quest });
        setToolCallRecorder(recordToolCall);
        logToolCall({ at: new Date(NOW), transport: 'agentSdk', tool: 'tomAi_readFile', durationMs: 12.345, resultChars: 300 });
        quest = 'default';
        logToolCall({ at: new Date(NOW + 1), transport: 'mcp', tool: 'tomAi_runCommand', durationMs: 900, resultChars: 20, error: 'exit 1\nstack…' });
        assert.deepEqual(readToolUseRecords(f), [
            { at: new Date(NOW).toISOString(), tool: 'tomAi_readFile', transport: 'agentSdk', quest: 'vscode_extension', window: 'w-1', ms: 12.3, chars: 300, ok: true },
            { at: new Date(NOW + 1).toISOString(), tool: 'tomAi_runCommand', transport: 'mcp', quest: '', window: 'w-1', ms: 900, chars: 20, ok: false, error: 'exit 1' },
        ]);
        // Not configured: nothing recorded, nothing thrown.
        configureToolUseStore(undefined, undefined);
        logToolCall({ at: new Date(NOW), transport: 'direct', tool: 'x', durationMs: 1, resultChars: 1 });
        assert.equal(readToolUseRecords(f).length, 2);
        // A store that cannot be written (its folder is a file): the call goes on.
        const blocked = path.join(SANDBOX, 'blocked');
        fs.writeFileSync(blocked, 'x');
        configureToolUseStore(path.join(blocked, 'calls.jsonl'), { windowId: 'w', quest: () => 'q' });
        assert.doesNotThrow(() => logToolCall({ at: new Date(NOW), transport: 'direct', tool: 'x', durationMs: 1, resultChars: 1 }));
        configureToolUseStore(undefined, undefined);
        assert.equal(toolUseRecordOf({ at: new Date(NOW), transport: 'direct', tool: 't', durationMs: -3, resultChars: 0 }, { windowId: 'w', quest: () => { throw new Error('x'); } }).ms, 0);
    });

    test('TUS-2: the bound', () => {
        assert.deepEqual(boundToolUse([rec(1, 31), rec(2, 29), rec(3, 1), rec(4, 0)], NOW, 2).map((r) => r.tool), ['t3', 't4'], 'too old dropped, then the newest 2');
        const f = file();
        // Every 3 appends a trim to the newest 4.
        for (let i = 0; i < 7; i++) { appendToolUseRecords(f, [rec(i)], { trimEvery: 3, maxRecords: 4, now: NOW }); }
        assert.deepEqual(readToolUseRecords(f).map((r) => r.tool), ['t2', 't3', 't4', 't5', 't6'], 'trimmed at the 6th append, one appended since');
        // Past the byte cap: trimmed on the next append.
        appendToolUseRecords(f, [rec(7)], { trimEvery: 1000, maxBytes: 10, maxRecords: 2, now: NOW });
        assert.deepEqual(readToolUseRecords(f).map((r) => r.tool), ['t6', 't7']);
        // At activation: the age bound.
        appendToolUseRecords(f, [rec(8, 40)], { trimEvery: 1000, now: NOW });
        fs.appendFileSync(f, '{"cut li\n');
        assert.equal(readToolUseRecords(f).length, 3, 'an unreadable line is left out');
        assert.equal(trimToolUseStore(f, { now: NOW }), 1);
        assert.deepEqual(readToolUseRecords(f).map((r) => r.tool), ['t6', 't7']);
        assert.equal(fs.existsSync(`${f}.lock`), false, 'the lock is released');
        clearToolUseStore(f);
        assert.deepEqual(readToolUseRecords(f), []);
        assert.equal(trimToolUseStore(path.join(SANDBOX, 'none.jsonl')), 0);
    });

    test('TUS-3: the shared append', async () => {
        const f = file();
        const script = path.join(SANDBOX, 'append-child.cjs');
        fs.writeFileSync(script, [
            `const { appendToolUseRecords } = require(${JSON.stringify(path.join(EXT, 'out', 'services', 'toolUseStore.js'))});`,
            'const [file, who] = process.argv.slice(2);',
            'for (let i = 0; i < 150; i++) {',
            '  appendToolUseRecords(file, [{ at: new Date().toISOString(), tool: `${who}-${i}`, transport: "direct", quest: "q", window: who, ms: i, chars: 1, ok: true, error: undefined }], { trimEvery: 100000 });',
            '}',
        ].join('\n'));
        await Promise.all(['a', 'b', 'c'].map((who) => new Promise<void>((resolve, reject) => {
            const child = fork(script, [f, who], { stdio: 'ignore' });
            child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`child ${who} exited ${code}`))));
        })));
        const lines = fs.readFileSync(f, 'utf8').split('\n').filter((l) => l);
        assert.equal(lines.length, 450, 'no record lost');
        const tools = new Set(readToolUseRecords(f).map((r) => r.tool));
        assert.equal(tools.size, 450, 'every line whole');
    });
});
