/**
 * Characterization of utils/qaTrailRecords.ts as it behaves today (idea agentkit_and_om, DP-part-extension-migration-3):
 * the files `_ai/quests/<quest>/question_and_answers/<yyyymmdd_hhmmss>_<description>.qa.yaml`, called directly on
 * temporary folders, so their replacement by the TypeScript API's journals module has something to pass.
 * services/__tests__/qaTrail.test.ts (QATR) covers the trail through the Q&A journal's writers and the schema; these
 * tests pin down the module's own rules.
 *
 *   QTCH-1 the text of a new file: the `$schema` line to the schema of the Tom root (the nearest folder above the real
 *          folder holding `.tom/tom_root.yaml`; a `.tom` without it is passed over; none without a root), the keys in a fixed order from `format: tom-qa-trail`, `formatVersion: 1`, undefined values and empty lists
 *          left out, multi-line texts as literal blocks
 *   QTCH-2 the states: a question is written `open`, an answer `given`, a given status kept; open → answered / closed
 *          by completing the file
 *   QTCH-3 the name: the local time stamp of the draft's `time` (now when it does not parse), the description with
 *          ß as ss, accents stripped, other runs of characters as `-`, cut at 60 without a trailing `-`, the kind when
 *          nothing is left; an existing file is never written over (created exclusively: `-2`, `-3`, …)
 *   QTCH-4 completing: the patch merged over the record in the same file, written atomically (a new inode, no
 *          temporary file); id, host, format and format version kept whatever the patch says; a file this process
 *          did not write is found by its id and host; another host's file, and an unknown id, are refused
 *   QTCH-5 reading back: every `.qa.yaml` file of the folder (other files and non-records skipped), by time then file
 *          name by localeCompare (the `-2` file of the same second before the first); parseQaTrailRecord refuses text that is no record (another format, no id, no host, bad YAML)
 *   QTCH-6 limits: an MD Browser document cut at 200 000 characters and marked; pruning counts only the host's own
 *          files, oldest name first, and does nothing below a limit of 1
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parse as parseYaml } from 'yaml';

import {
    QA_TRAIL_DESCRIPTION_MAX, QA_TRAIL_DOCUMENT_MAX, QA_TRAIL_FOLDER, findQaTrailFile, parseQaTrailRecord, pruneQaTrail, qaTrailDescription,
    qaTrailFileName, qaTrailTimestamp, readQaTrail, renderQaTrailRecord, trailDocumentText, updateQaTrailRecord, writeQaTrailRecord,
    type QaTrailDraft, type QaTrailRecord,
} from '../qaTrailRecords.js';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'qa-trail-ch-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

let n = 0;
/** A fresh quest folder in the sandbox. */
const questFolder = (): string => path.join(SANDBOX, `ws${++n}`, '_ai', 'quests', 'q');
const question = (over: Partial<QaTrailDraft> = {}): QaTrailDraft => ({
    id: 'q-1', kind: 'question', quest: 'q', host: 'h1', run: 'default', tool: 'tomAi_askUser',
    time: '2026-12-30T10:11:12.000Z', title: 'Which one?', ...over,
});

/** The `$schema` line qaTrail writes for a file in `dir`: the topmost `.tom` above it, or none. */
function expectedSchemaLine(dir: string): string | undefined {
    const real = fs.realpathSync(dir);
    for (let cur = real; ; cur = path.dirname(cur)) {
        if (fs.existsSync(path.join(cur, '.tom', 'tom_root.yaml'))) {
            return `# yaml-language-server: $schema=${path.relative(real, path.join(cur, '.tom', 'json-schema/ai/qa-trail.schema.json')).split(path.sep).join('/')}`;
        }
        if (path.dirname(cur) === cur) { return undefined; }
    }
}

describe('the Q&A trail files (characterization)', () => {
    test('QTCH-1 the text of a new file', () => {
        const qf = questFolder();
        const file = writeQaTrailRecord(qf, question({ questions: ['Line one\nline two'], choices: [], session: undefined, todo: 't1' }));
        const dir = path.join(qf, QA_TRAIL_FOLDER);
        assert.equal(path.dirname(file), dir);
        const schema = expectedSchemaLine(dir);
        const body = [
            'format: tom-qa-trail',
            'formatVersion: 1',
            'id: q-1',
            'kind: question',
            'status: open',
            'quest: q',
            'host: h1',
            'run: default',
            'todo: t1',
            'tool: tomAi_askUser',
            'time: 2026-12-30T10:11:12.000Z',
            'title: Which one?',
            'questions:',
            '  - |-',
            '    Line one',
            '    line two',
        ];
        assert.equal(fs.readFileSync(file, 'utf8'), `${schema ? `${schema}\n` : ''}${body.join('\n')}\n`,
            'fixed key order; the undefined session and the empty choices left out');

        // The nearest Tom root wins (`.tom/tom_root.yaml`); a `.tom` without it is passed over; without a folder no
        // schema line.
        const ws = path.join(SANDBOX, 'tomtop');
        fs.mkdirSync(path.join(ws, '.tom'), { recursive: true });
        fs.writeFileSync(path.join(ws, '.tom', 'tom_root.yaml'), 'root: true\n');
        fs.mkdirSync(path.join(ws, 'inner', '.tom'), { recursive: true });
        const inner = path.join(ws, 'inner', '_ai', 'quests', 'q', QA_TRAIL_FOLDER);
        fs.mkdirSync(inner, { recursive: true });
        const rec = parseQaTrailRecord(fs.readFileSync(file, 'utf8'))!;
        assert.equal(renderQaTrailRecord(rec, inner).split('\n')[0], expectedSchemaLine(inner));
        assert.equal(expectedSchemaLine(inner), '# yaml-language-server: $schema=../../../../../.tom/json-schema/ai/qa-trail.schema.json', 'the root\'s, not inner/.tom');
        assert.ok(!renderQaTrailRecord(rec).startsWith('#'), 'no folder: no schema line');
    });

    test('QTCH-2 the states', () => {
        const qf = questFolder();
        const read = (f: string): QaTrailRecord => parseYaml(fs.readFileSync(f, 'utf8')) as QaTrailRecord;
        assert.equal(read(writeQaTrailRecord(qf, question({ id: 'q-open' }))).status, 'open');
        assert.equal(read(writeQaTrailRecord(qf, question({ id: 'g-1', kind: 'answer', title: 'An answer', text: 'Yes.' }))).status, 'given');
        assert.equal(read(writeQaTrailRecord(qf, question({ id: 'q-closed', status: 'closed' }))).status, 'closed', 'a given status kept');

        const answer = { text: '(b)', by: 'vscode', at: '2026-12-30T10:12:00.000Z', outcome: 'queued the review' };
        assert.equal(updateQaTrailRecord(qf, 'q-open', 'h1', { status: 'answered', answer }), true);
        const done = readQaTrail(qf).find((e) => e.id === 'q-open')!;
        assert.equal(done.status, 'answered');
        assert.deepEqual(done.answer, answer);
    });

    test('QTCH-3 the name', () => {
        const t = new Date('2026-12-30T10:11:12.000Z');
        assert.equal(qaTrailTimestamp(t).length, 15);
        assert.match(qaTrailTimestamp(t), /^\d{8}_\d{6}$/);
        assert.equal(qaTrailFileName(t, 'Größe — Ä Frage?', 'question'), `${qaTrailTimestamp(t)}_Grosse-A-Frage.qa.yaml`);
        assert.equal(qaTrailFileName(t, '!!!', 'answer', 3), `${qaTrailTimestamp(t)}_answer-3.qa.yaml`, 'the kind when nothing is left; the n-th');
        const long = qaTrailDescription(`${'a'.repeat(QA_TRAIL_DESCRIPTION_MAX - 1)} bcd`, 'x');
        assert.equal(long, 'a'.repeat(QA_TRAIL_DESCRIPTION_MAX - 1), 'cut at 60 without a trailing -');

        const qf = questFolder();
        const draft = question({ id: 'same-1', title: 'Same title' });
        const first = writeQaTrailRecord(qf, draft);
        const second = writeQaTrailRecord(qf, { ...draft, id: 'same-2', host: 'h2' });
        const third = writeQaTrailRecord(qf, { ...draft, id: 'same-3' });
        const stamp = qaTrailTimestamp(new Date(draft.time));
        assert.deepEqual([first, second, third].map((f) => path.basename(f)),
            [`${stamp}_Same-title.qa.yaml`, `${stamp}_Same-title-2.qa.yaml`, `${stamp}_Same-title-3.qa.yaml`]);
        assert.equal(parseQaTrailRecord(fs.readFileSync(first, 'utf8'))!.id, 'same-1', 'never written over');

        const now = new Date('2026-01-02T03:04:05.000Z');
        const undated = writeQaTrailRecord(qf, question({ id: 'u-1', time: 'not a time', title: 'Undated' }), { now });
        assert.equal(path.basename(undated), `${qaTrailTimestamp(now)}_Undated.qa.yaml`, 'now when the time does not parse');
    });

    test('QTCH-4 completing', () => {
        const qf = questFolder();
        const file = writeQaTrailRecord(qf, question({ id: 'q-c', choices: ['a', 'b'] }));
        const inode = fs.statSync(file).ino;
        assert.equal(updateQaTrailRecord(qf, 'q-c', 'h1', {
            status: 'closed', answer: { text: '', by: 'timeout', at: '2026-12-30T11:00:00.000Z' },
            id: 'other', host: 'h9', formatVersion: 7, format: 'x' as never,
        }), true);
        assert.notEqual(fs.statSync(file).ino, inode, 'written atomically: a new file renamed over it');
        assert.deepEqual(fs.readdirSync(path.dirname(file)), [path.basename(file)], 'no temporary file');
        const rec = parseQaTrailRecord(fs.readFileSync(file, 'utf8'))!;
        assert.equal(rec.id, 'q-c');
        assert.equal(rec.host, 'h1');
        assert.equal(rec.format, 'tom-qa-trail');
        assert.equal(rec.formatVersion, 1);
        assert.equal(rec.status, 'closed');
        assert.deepEqual(rec.choices, ['a', 'b'], 'the rest kept');

        // A file this process did not write: found by id and host.
        const dir = path.dirname(file);
        const handFile = path.join(dir, '20250101_000000_by-hand.qa.yaml');
        fs.writeFileSync(handFile, renderQaTrailRecord({ ...rec, id: 'q-hand', status: 'open' } as QaTrailRecord));
        assert.equal(findQaTrailFile(qf, 'q-hand', 'h1'), handFile);
        assert.equal(updateQaTrailRecord(qf, 'q-hand', 'h1', { status: 'answered' }), true);
        assert.equal(parseQaTrailRecord(fs.readFileSync(handFile, 'utf8'))!.status, 'answered');

        assert.equal(updateQaTrailRecord(qf, 'q-c', 'h2', { status: 'answered' }), false, 'another host\'s file');
        assert.equal(updateQaTrailRecord(qf, 'q-none', 'h1', { status: 'answered' }), false, 'an unknown id');
        assert.equal(findQaTrailFile(questFolder(), 'q-c', 'h1'), undefined, 'no trail folder');
    });

    test('QTCH-5 reading back', () => {
        const qf = questFolder();
        writeQaTrailRecord(qf, question({ id: 'late', time: '2026-12-30T12:00:00.000Z', title: 'Late' }));
        writeQaTrailRecord(qf, question({ id: 'early', time: '2026-12-30T08:00:00.000Z', title: 'Early' }));
        writeQaTrailRecord(qf, question({ id: 'early-b', time: '2026-12-30T08:00:00.000Z', title: 'Early' }));
        const dir = path.join(qf, QA_TRAIL_FOLDER);
        fs.writeFileSync(path.join(dir, 'notes.md'), 'not a trail file\n');
        fs.writeFileSync(path.join(dir, '20261230_090000_other.qa.yaml'), 'format: something-else\nid: x\nhost: h1\n');
        assert.deepEqual(readQaTrail(qf).map((e) => e.id), ['early-b', 'early', 'late'],
            'by time, then file name by localeCompare: `…_Early-2.qa.yaml` sorts before `…_Early.qa.yaml`');
        assert.ok(readQaTrail(qf).every((e) => e.file.endsWith('.qa.yaml')));
        assert.deepEqual(readQaTrail(questFolder()), [], 'no trail folder');

        assert.equal(parseQaTrailRecord('format: tom-qa-trail\nhost: h1\n'), undefined, 'no id');
        assert.equal(parseQaTrailRecord('format: tom-qa-trail\nid: x\n'), undefined, 'no host');
        assert.equal(parseQaTrailRecord('format: other\nid: x\nhost: h\n'), undefined, 'another format');
        assert.equal(parseQaTrailRecord('format: [\n'), undefined, 'bad YAML');
        assert.equal(parseQaTrailRecord('format: tom-qa-trail\nid: x\nhost: h\n')?.id, 'x');
    });

    test('QTCH-6 limits', () => {
        assert.equal(QA_TRAIL_DOCUMENT_MAX, 200_000);
        assert.deepEqual(trailDocumentText('short'), { text: 'short' });
        const cut = trailDocumentText('x'.repeat(QA_TRAIL_DOCUMENT_MAX + 5));
        assert.equal(cut.text.length, QA_TRAIL_DOCUMENT_MAX);
        assert.equal(cut.truncated, true);

        const qf = questFolder();
        for (const [i, host] of [[1, 'h1'], [2, 'h2'], [3, 'h1'], [4, 'h1']] as const) {
            writeQaTrailRecord(qf, question({ id: `p-${i}`, host, time: `2026-12-30T0${i}:00:00.000Z`, title: `P ${i}` }));
        }
        assert.equal(pruneQaTrail(qf, 'h1', 0), 0, 'below a limit of 1: nothing');
        assert.equal(pruneQaTrail(qf, 'h1', 1), 2, 'the host\'s two oldest of three');
        assert.deepEqual(readQaTrail(qf).map((e) => e.id), ['p-2', 'p-4'], 'the other host\'s file counts for that host only');
        writeQaTrailRecord(qf, question({ id: 'p-5', host: 'h1', time: '2026-12-30T05:00:00.000Z', title: 'P 5' }), { maxFiles: 1 });
        assert.deepEqual(readQaTrail(qf).map((e) => e.id), ['p-2', 'p-5'], 'a write with maxFiles prunes the writer\'s host');
    });
});
