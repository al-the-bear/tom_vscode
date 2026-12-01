/**
 * The machine's tool-use store (peqa2): one record per agent tool call —
 * tool, transport, quest, window, end time, duration, result size, ok or the
 * error's first line — in one file under the extension's global storage
 * (`<globalStorage>/tool-use/calls.jsonl`, one JSON record per line), shared by
 * every window of the machine. utils/toolCallLog.ts hands each call over as it
 * logs it ({@link recordToolCall}); the TOOL USE view (@TOM VSC) and
 * tomAi_getToolUseStats aggregate it (utils/toolUseStats.ts).
 *
 * - **Shared append:** every append, trim and reset runs under the lock the
 *   notification log uses (services/notificationLog.ts `withFileLock`).
 * - **Bounded:** at most {@link TOOL_USE_MAX_RECORDS} records and none older
 *   than {@link TOOL_USE_MAX_AGE_DAYS} days. An append does not read the file:
 *   the trim runs at activation, every {@link TOOL_USE_TRIM_EVERY} appends of a
 *   window, and whenever the file grows past {@link TOOL_USE_MAX_BYTES}.
 * - **Never fails its caller:** a record that cannot be written is dropped.
 *
 * vscode-free.
 */

import * as fs from 'fs';
import * as path from 'path';

import { withFileLock } from './notificationLog';
import type { ToolCallLogEntry } from '../utils/toolCallLog';
import type { ToolUseRecord } from '../utils/toolUseStats';

export const TOOL_USE_MAX_RECORDS = 100_000;
export const TOOL_USE_MAX_AGE_DAYS = 30;
/** The appends of one window between two trims. */
export const TOOL_USE_TRIM_EVERY = 500;
/** A file past this size is trimmed on the next append (100,000 records are about 20 MB). */
export const TOOL_USE_MAX_BYTES = 32 * 1024 * 1024;

/** Where the records go and what they take from the window. */
export interface ToolUseContext {
    windowId: string;
    /** The window's quest ('' without one). */
    quest(): string;
}

let storeFile: string | undefined;
let context: ToolUseContext | undefined;
let appendsSinceTrim = 0;

/** Register the store's file and the window's context (activation); undefined: nothing is recorded. */
export function configureToolUseStore(file: string | undefined, ctx: ToolUseContext | undefined): void {
    storeFile = file;
    context = ctx;
    appendsSinceTrim = 0;
}

/** The store's file, when configured. */
export function toolUseStoreFile(): string | undefined {
    return storeFile;
}

/** The record of a logged call, with the window's quest and id. */
export function toolUseRecordOf(e: ToolCallLogEntry, ctx: ToolUseContext): ToolUseRecord {
    let quest = '';
    try { quest = ctx.quest() || ''; } catch { quest = ''; }
    return {
        at: e.at.toISOString(),
        tool: e.tool,
        transport: e.transport,
        quest: quest === 'default' ? '' : quest,
        window: ctx.windowId,
        ms: Math.max(0, Math.round(e.durationMs * 10) / 10),
        chars: e.resultChars,
        ok: e.error === undefined,
        ...(e.error !== undefined ? { error: e.error.split('\n')[0].trim().slice(0, 300) } : {}),
    };
}

/** Record one call (utils/toolCallLog.ts's recorder). Never throws. */
export function recordToolCall(e: ToolCallLogEntry): void {
    if (!storeFile || !context) { return; }
    try {
        appendToolUseRecords(storeFile, [toolUseRecordOf(e, context)]);
    } catch (err) {
        console.warn(`[toolUse] a call was not recorded: ${(err as Error).message}`);
    }
}

/**
 * Append `records` to the store at `file` (created with its folder) under its
 * lock; trim it every `trimEvery` appends of this process and when it is past
 * `maxBytes`.
 */
export function appendToolUseRecords(
    file: string,
    records: readonly ToolUseRecord[],
    opts: { trimEvery?: number; maxBytes?: number; maxRecords?: number; maxAgeDays?: number; now?: number } = {},
): void {
    if (!records.length) { return; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    withFileLock(file, () => {
        fs.appendFileSync(file, records.map((r) => `${JSON.stringify(r)}\n`).join(''), 'utf-8');
        appendsSinceTrim += records.length;
        let size = 0;
        try { size = fs.statSync(file).size; } catch { size = 0; }
        if (appendsSinceTrim >= (opts.trimEvery ?? TOOL_USE_TRIM_EVERY) || size > (opts.maxBytes ?? TOOL_USE_MAX_BYTES)) {
            appendsSinceTrim = 0;
            trimLocked(file, opts);
        }
    });
}

/** The records the bound keeps: at most `maxRecords`, none older than `maxAgeDays` (the newest kept). */
export function boundToolUse(records: readonly ToolUseRecord[], now: number, maxRecords = TOOL_USE_MAX_RECORDS, maxAgeDays = TOOL_USE_MAX_AGE_DAYS): ToolUseRecord[] {
    const since = now - maxAgeDays * 86_400_000;
    const young = records.filter((r) => Date.parse(r.at) >= since);
    return young.length > maxRecords ? young.slice(young.length - maxRecords) : young;
}

function trimLocked(file: string, opts: { maxRecords?: number; maxAgeDays?: number; now?: number }): number {
    const records = readToolUseRecords(file);
    const kept = boundToolUse(records, opts.now ?? Date.now(), opts.maxRecords, opts.maxAgeDays);
    if (kept.length === records.length) { return 0; }
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, kept.map((r) => `${JSON.stringify(r)}\n`).join(''), 'utf-8');
    fs.renameSync(tmp, file);
    return records.length - kept.length;
}

/** Trim the store now (activation): answers how many records went. */
export function trimToolUseStore(file: string, opts: { maxRecords?: number; maxAgeDays?: number; now?: number } = {}): number {
    if (!fs.existsSync(file)) { return 0; }
    return withFileLock(file, () => trimLocked(file, opts));
}

/** Clear the store (the view's Reset, after a confirm). */
export function clearToolUseStore(file: string): void {
    if (!fs.existsSync(file)) { return; }
    withFileLock(file, () => { fs.writeFileSync(file, '', 'utf-8'); });
}

/** The store's records, oldest first (unreadable lines left out). */
export function readToolUseRecords(file: string): ToolUseRecord[] {
    let text = '';
    try { text = fs.readFileSync(file, 'utf-8'); } catch { return []; }
    const out: ToolUseRecord[] = [];
    for (const line of text.split('\n')) {
        if (!line.trim()) { continue; }
        try {
            const r = JSON.parse(line) as ToolUseRecord;
            if (r && typeof r.tool === 'string' && typeof r.at === 'string' && typeof r.ms === 'number') { out.push(r); }
        } catch { /* a cut line: left out */ }
    }
    return out;
}
