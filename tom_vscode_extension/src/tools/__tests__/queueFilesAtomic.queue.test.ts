/**
 * The queue folder's files (src/storage/queueFileStorage.ts), shared by every window of the machine:
 *
 *   QFA-1 writeEntry writes an entry atomically: a reader in another process, polling it while it is
 *         rewritten, never reads it empty or half written; no temporary file is left
 *   QFA-2 writeQueueSettings writes queue-settings.yaml the same way
 *   QFA-3 a YAML list in queue-settings.yaml reads as no settings
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'queue-atomic-')));
const WS = path.join(SANDBOX, 'ws');
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });
fs.writeFileSync(path.join(WS, '.tom', 'tom_root.yaml'), 'name: sandbox\n');
fs.mkdirSync(path.join(WS, '_ai'), { recursive: true });

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub({ workspaceFolders: [WS] });

import { getQueueFolder, readQueueSettings, writeEntry, writeQueueSettings, type QueueFileYaml, type QueueSettings } from '../../storage/queueFileStorage.js';

/** The last key of every version written: a read that lacks it is a partial read. */
const END = 'END-OF-FILE-MARKER';
const BIG = 400_000;

/** Poll `file` from a child process until `stopFile` exists; answer the counts of what it saw. */
function pollInChild(file: string, stopFile: string): Promise<{ reads: number; empty: number; partial: number }> {
    const script = `
        const fs = require('fs');
        let reads = 0, empty = 0, partial = 0;
        while (!fs.existsSync(${JSON.stringify(stopFile)})) {
            let text;
            try { text = fs.readFileSync(${JSON.stringify(file)}, 'utf8'); } catch { continue; }
            reads++;
            if (text.length === 0) { empty++; }
            else if (!text.includes(${JSON.stringify(END)}) || text.length < ${BIG}) { partial++; }
        }
        process.stdout.write(JSON.stringify({ reads, empty, partial }));
    `;
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ['-e', script]);
        let out = '';
        child.stdout.on('data', (d) => { out += d; });
        child.on('error', reject);
        child.on('close', () => { try { resolve(JSON.parse(out)); } catch (e) { reject(e); } });
    });
}

/** Rewrite a file for 1.5 s with `write` while a child polls it; answer what the child saw and the writes. */
async function hammer(file: string, write: (n: number) => void): Promise<{ writes: number; reads: number; empty: number; partial: number }> {
    const stop = `${file}.stop`;
    write(0);
    const reader = pollInChild(file, stop);
    await new Promise((r) => setTimeout(r, 300));
    const until = Date.now() + 1500;
    let writes = 0;
    while (Date.now() < until) {
        write(++writes);
        if (writes % 20 === 0) { await new Promise((r) => setImmediate(r)); }
    }
    fs.writeFileSync(stop, '');
    const seen = await reader;
    fs.rmSync(stop, { force: true });
    return { writes, ...seen };
}

const temporaries = (folder: string): string[] => fs.readdirSync(folder).filter((f) => f.endsWith('.tmp'));

describe('queue files written atomically', () => {
    test('QFA-1: an entry', async () => {
        const folder = getQueueFolder()!;
        assert.equal(folder, path.join(WS, '_ai', 'queue'));
        let file = '';
        const seen = await hammer(path.join(folder, 'atomic.entry.queue.yaml'), (n) => {
            const doc = { meta: {}, prompt: { text: (n % 2 ? 'a' : 'b').repeat(BIG) }, end: END } as unknown as QueueFileYaml;
            file = writeEntry('atomic', doc, 'atomic.entry.queue.yaml')!;
        });
        assert.ok(file && fs.existsSync(file));
        assert.ok(seen.writes > 20 && seen.reads > 20, `enough writes and reads (${seen.writes}, ${seen.reads})`);
        assert.deepEqual({ empty: seen.empty, partial: seen.partial }, { empty: 0, partial: 0 }, 'never empty or half written');
        assert.deepEqual(temporaries(folder), [], 'no temporary file left');
    });

    test('QFA-2: the settings', async () => {
        const folder = getQueueFolder()!;
        const seen = await hammer(path.join(folder, 'queue-settings.yaml'), (n) => {
            assert.equal(writeQueueSettings({ big: (n % 2 ? 'a' : 'b').repeat(BIG), end: END } as unknown as QueueSettings), true);
        });
        assert.ok(seen.writes > 20 && seen.reads > 20, `enough writes and reads (${seen.writes}, ${seen.reads})`);
        assert.deepEqual({ empty: seen.empty, partial: seen.partial }, { empty: 0, partial: 0 }, 'never empty or half written');
        assert.deepEqual(temporaries(folder), [], 'no temporary file left');
    });

    test('QFA-3: a list is no settings', () => {
        const folder = getQueueFolder()!;
        fs.writeFileSync(path.join(folder, 'queue-settings.yaml'), '- autoSendEnabled: true\n- b\n');
        assert.equal(readQueueSettings(), undefined);
        fs.writeFileSync(path.join(folder, 'queue-settings.yaml'), 'autoSendEnabled: true\n');
        assert.deepEqual(readQueueSettings(), { autoSendEnabled: true }, 'a mapping still reads');
    });
});
