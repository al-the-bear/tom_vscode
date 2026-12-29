/**
 * The spec write tools on a large document in another writer's layout (LD-*):
 * Blueprints of some 0.55 MB and 1.8 MB (the Meridian sample with its first
 * user category repeated 400 and 1 600 times), written with the key order and scalar
 * styles of a different encoder (every plain scalar as a `|2-` block, `userType`
 * and `description` in the order the SOM encoder does not write them). The SOM document store keeps the file's own text
 * wherever an edit did not change a value (mergeYamlLayout), and the dry-run
 * diff stays bounded (unifiedDiff).
 *
 *   (In linear time: each call is made on both documents, and four times the document may take at most
 *   SCALING_RATIO (6) times this process's CPU time, which other processes' load does not stretch. Linear work
 *   takes at most 4x — less, with the fixed part of each call — quadratic work 16x. The layout-keeping write this
 *   guards took minutes on the 16 MB Tom UAM Blueprint when it was quadratic; at 1.8 MB such a quadratic part would
 *   be about as large as the linear one, which puts four times the document at about 6x. A smaller quadratic part
 *   passes: the check keeps the write from going quadratic in a way that matters at these sizes, not every way.
 *   Every call also stays within SECONDS.)
 *   LD-1  tomAi_specSetContent with `marked: true` succeeds in linear time; the only lines that change are
 *         the edited value's and the model-version stamp's
 *   LD-2  tomAi_specDecideMarks with `all: accept` succeeds in linear time and leaves the file as a plain
 *         write of the new text would; its dry run answers a small diff and writes nothing
 *   LD-3  the encoder's own output is not what the file holds — the test document really is in a
 *         foreign layout
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub();

import { SomModelService } from '../../services/som-model-service.js';
import { SomDocumentStore } from '../../services/som-document-store.js';
import type { SpecToolDeps } from '../spec-tool-common.js';
import { specSetContentImpl } from '../spec-edit-tools.js';
import { specDecideMarksImpl } from '../spec-annotation-tools.js';

const SAMPLES = path.resolve(__dirname, '..', '..', '..', '..', '..', 'ai_build', 'tom_som_dart_v0', 'documents');
const MERIDIAN_YAML = fs.readFileSync(path.join(SAMPLES, 'meridian_order_management.tomspecs.yaml'), 'utf8');

/** The two documents: the user category repeated this often, the larger four times as often. */
const SMALL_COPIES = 400;
const COPIES = 4 * SMALL_COPIES;
/** Four times the document in at most this many times the CPU time: linear is at most 4, quadratic 16 (header). */
const SCALING_RATIO = 6;
/**
 * The limit on this process's CPU time (user + system) for one call: the tools take a few seconds on the 16 MB Tom
 * UAM Blueprint, and the layout-keeping write they guard took minutes before. CPU time, not wall-clock time: other
 * processes on a loaded machine (other sessions' builds and test runs) slow the clock, not the work.
 */
const SECONDS = 30;
const VALUE = 'SBP/content';

/** Every plain `key: value` outside block scalars written as a `|2-` block, as another encoder does. */
function asBlocks(text: string): string {
    const out: string[] = [];
    let blockIndent = -1;
    let inDocument = false;
    for (const line of text.split('\n')) {
        const indent = line.length - line.trimStart().length;
        if (blockIndent >= 0 && (line.trim() === '' || indent > blockIndent)) { out.push(line); continue; }
        blockIndent = -1;
        if (line === 'document:') { inDocument = true; }
        const m = /^( *)([^\s#][^:]*): (.+)$/.exec(line);
        if (m && /^\|/.test(m[3])) { blockIndent = indent; out.push(line); continue; }
        if (inDocument && m && !/^["{[]/.test(m[3])) {
            out.push(`${m[1]}${m[2]}: |2-`, `${m[1]}  ${m[3]}`);
            continue;
        }
        out.push(line);
    }
    return out.join('\n');
}

/** Meridian with its first user category repeated `count` times, in another encoder's layout. */
function largeForeignBlueprint(count: number): string {
    const lines = MERIDIAN_YAML.split('\n');
    const start = lines.indexOf('          UCE-USER-1:');
    assert.ok(start > 0, 'the sample has its first user category where the test expects it');
    let end = start + 1;
    while (lines[end].startsWith('           ')) { end++; }
    const item = lines.slice(start, end);
    const description = item.findIndex((l) => l.trim() === 'description: |2-');
    const userType = item.findIndex((l) => l.trim() === 'userType: |2-');
    // The two fields side by side (each a key and one value line), in the order the model gives them.
    const first = Math.min(description, userType);
    const second = Math.max(description, userType);
    assert.ok(first >= 0 && second === first + 2, 'userType and description, one line each, side by side');
    const copies: string[] = [];
    for (let k = 1; k <= count; k++) {
        const copy = item.map((l) => l.replace('UCE-USER-1:', `UCE-USER-${k}:`).replace('Order Operations Clerk', `Order Operations Clerk ${k}`));
        // The other encoder's field order: the two fields swapped.
        copies.push(...copy.slice(0, first), ...copy.slice(second, second + 2), ...copy.slice(first, first + 2), ...copy.slice(second + 2));
    }
    return asBlocks([...lines.slice(0, start), ...copies, ...lines.slice(end)].join('\n'));
}

const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-large-'));
const service = SomModelService.instance;
const store = new SomDocumentStore(service);
const deps: SpecToolDeps = { wsRoot: ws, store, service };
const LARGE = largeForeignBlueprint(COPIES);
const SMALL = largeForeignBlueprint(SMALL_COPIES);
const read = (name: string): string => fs.readFileSync(path.join(ws, name), 'utf8');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = async (impl: (d: SpecToolDeps, i: any) => Promise<string>, input: object): Promise<Json> => JSON.parse(await impl(deps, input));
let counter = 0;
function fresh(text = LARGE): string {
    const file = `large${++counter}.tomspecs.yaml`;
    fs.writeFileSync(path.join(ws, file), text);
    return file;
}

/** The lines of `before` that `after` no longer has, by number, from a line diff of the two. */
function removedLines(before: string, after: string): number[] {
    const a = before.split('\n');
    const b = after.split('\n');
    let p = 0;
    while (p < a.length && p < b.length && a[p] === b[p]) { p++; }
    let s = 0;
    while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) { s++; }
    // Changes are in [p, a.length - s); lines there that `after` keeps verbatim are not removed.
    const kept = new Set(b.slice(p, b.length - s));
    const removed: number[] = [];
    for (let i = p; i < a.length - s; i++) { if (!kept.has(a[i])) { removed.push(i); } }
    return removed;
}

/** The line range of the root's content value in `text` (its key line to the next key at that indent). */
function rootContentLines(text: string): Set<number> {
    const lines = text.split('\n');
    const start = lines.indexOf('    content: |2-');
    let end = start + 1;
    while (lines[end].trim() === '' || lines[end].startsWith('      ')) { end++; }
    return new Set(Array.from({ length: end - start }, (_, k) => start + k));
}

async function timed<T>(what: string, f: () => Promise<T>): Promise<{ result: T; seconds: number }> {
    const started = Date.now();
    const cpu = process.cpuUsage();
    const result = await f();
    const used = process.cpuUsage(cpu);
    const seconds = (used.user + used.system) / 1e6;
    assert.ok(seconds < SECONDS, `${what} took ${seconds.toFixed(1)} s of CPU (${((Date.now() - started) / 1000).toFixed(1)} s on the clock)`);
    return { result, seconds };
}

/** A call on the small document, then on the large one: each within SECONDS, together in linear time. */
async function scaling<T>(what: string, onSmall: () => Promise<T>, onLarge: () => Promise<T>): Promise<{ small: T; large: T; message: string }> {
    const s = await timed(`${what} (${SMALL_COPIES} copies)`, onSmall);
    const l = await timed(`${what} (${COPIES} copies)`, onLarge);
    const ratio = l.seconds / Math.max(s.seconds, 0.001);
    const message = `${what}: ${s.seconds.toFixed(2)} s of CPU for ${SMALL_COPIES} copies, ${l.seconds.toFixed(2)} s for ${COPIES} (${ratio.toFixed(2)}x)`;
    assert.ok(ratio < SCALING_RATIO, `four times the document took ${ratio.toFixed(2)}x the CPU time; linear is at most 4, quadratic 16 — ${message}`);
    return { small: s.result, large: l.result, message };
}

const MARKED_TEXT = 'Solution Blueprint for the MOM programme, rewritten.';
/** The root's content written with `marked: true` into a fresh copy of each document, once (LD-1, LD-2). */
let markedWrites: Promise<{ small: string; large: string; message: string }> | undefined;
function markedFiles(): Promise<{ small: string; large: string; message: string }> {
    markedWrites ??= (async () => {
        const input = (file: string) => ({ file, path: VALUE, text: MARKED_TEXT, marked: true });
        // Not timed: the first marked write pays for what the write path sets up once, which would hide the ratio.
        assert.equal((await run(specSetContentImpl, input(fresh(SMALL)))).ok, true);
        const small = fresh(SMALL);
        const large = fresh();
        const r = await scaling('tomAi_specSetContent marked', () => run(specSetContentImpl, input(small)), () => run(specSetContentImpl, input(large)));
        assert.equal(r.small.ok, true, JSON.stringify(r.small).slice(0, 500));
        assert.equal(r.large.ok, true, JSON.stringify(r.large).slice(0, 500));
        return { small, large, message: r.message };
    })();
    return markedWrites;
}

describe('Spec write tools on a large document', () => {
    after(() => fs.rmSync(ws, { recursive: true, force: true }));

    test('LD-3: the test document is in a foreign layout', () => {
        assert.ok(LARGE.length > 1_500_000, `${(SMALL.length / 1e6).toFixed(2)} MB and ${(LARGE.length / 1e6).toFixed(2)} MB`);
        const loaded = store.load(path.join(ws, fresh()));
        assert.equal(loaded.readOnlyReason, null);
        const encoded = store.render(loaded, { stamp: loaded.stamp });
        assert.notEqual(encoded, LARGE);
        assert.ok(removedLines(LARGE, encoded).length > COPIES, 'the encoder would rewrite most of the file');
    });

    test('LD-1: a marked write changes only the value and the stamp', async (t) => {
        const { large: file, message } = await markedFiles();
        t.diagnostic(message);
        const after = read(file);
        assert.match(after, /\{(?:~~|--|\+\+) /, 'the change is written as marks');
        const allowed = rootContentLines(LARGE);
        allowed.add(LARGE.split('\n').findIndex((l) => l.startsWith('modelVersion: ')));
        const outside = removedLines(LARGE, after).filter((i) => !allowed.has(i));
        assert.deepEqual(outside.slice(0, 5), [], 'no line outside the edited value and the stamp changed');
    });

    test('LD-2: accepting every mark', async (t) => {
        const { small, large } = await markedFiles();
        const marked = read(large);
        const dry = await scaling('tomAi_specDecideMarks dry run',
            () => run(specDecideMarksImpl, { file: small, all: 'accept', dryRun: true }),
            () => run(specDecideMarksImpl, { file: large, all: 'accept', dryRun: true }));
        t.diagnostic(dry.message);
        assert.equal(dry.large.ok, true, JSON.stringify(dry.large).slice(0, 500));
        assert.equal(read(large), marked, 'a dry run writes nothing');
        assert.ok(dry.large.diff.split('\n').length < 40, `a small diff (${dry.large.diff.split('\n').length} lines)`);
        const r = await scaling('tomAi_specDecideMarks all accept',
            () => run(specDecideMarksImpl, { file: small, all: 'accept' }),
            () => run(specDecideMarksImpl, { file: large, all: 'accept' }));
        t.diagnostic(r.message);
        assert.equal(r.small.ok, true, JSON.stringify(r.small).slice(0, 500));
        assert.equal(r.large.ok, true, JSON.stringify(r.large).slice(0, 500));
        // The plain write to compare with, on the small document: the layout is kept the same way at any size.
        const plain = fresh(SMALL);
        assert.equal((await run(specSetContentImpl, { file: plain, path: VALUE, text: MARKED_TEXT })).ok, true);
        assert.equal(read(small), read(plain), 'accepted marks leave the file a plain write leaves');
    });
});
