/**
 * The Q&A trail (src/utils/qaTrailRecords.ts) and its writers in the Q&A journal service (src/services/questionsAndAnswers.ts):
 * `_ai/quests/<quest>/question_and_answers/<yyyymmdd_hhmmss>_<description>.qa.yaml`, one file per ask and answer.
 *
 *   QT-1 the file name: local time stamp, the description from the title (letters, digits, `-`, at most 60), a taken
 *        name gets `-2`; a title without letters falls back to the kind
 *   QT-2 an ask: its file written when it opens (status open, quest, host, run, session, todo, queue item, tool,
 *        title, questions, choices), completed in the same file when it is answered (status answered, the answer, who,
 *        when, what it set off); a timed-out ask is `closed`
 *   QT-3 an MD Browser ask keeps its document as shown, and as answered when it still exists
 *   QT-4 a resolution with no file of this host (the intercepted AskUserQuestion, a message into a running turn)
 *        writes it whole
 *   QT-5 an answer of tomAi_answerUser: its file with the user's question, the answer, the suggested prompts and todos
 *   QT-6 a second machine's file is never touched: not completed (this host writes its own), not pruned
 *   QT-7 the limit: past `maxFiles` the host's own oldest files go
 *   QT-8 every file written validates against src/config/qa-trail.schema.json, and the reader lists them oldest first
 *   QT-9 the schema is in the generated `json-schema/ai` set, and activation configures the trail with the compact
 *        trail's key
 *   QT-10 (qaschema1) the schema line names the root's schema (the folder of `.tom/tom_root.yaml`, not a `.tom` above
 *        it such as `~/.tom`), relative to the real file: written through a symlinked `_ai` mount it is the path from
 *        the real clone, and it resolves there; a `.tom` that marks no root is passed over
 *   QT-11 (qatrailord1) records of the same second with the same title (`<desc>`, `<desc>-2`, … `<desc>-10`) are read
 *        in the order they were written, and the limit removes the first of them first
 */

import { describe, test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import Ajv2020 from 'ajv/dist/2020';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import {
    QA_TRAIL_FOLDER, parseQaTrailRecord, pruneQaTrail, qaTrailSchemaLine, qaTrailFileName, qaTrailTimestamp, readQaTrail,
    writeQaTrailRecord, type QaTrailRecord,
} from '../../utils/qaTrailRecords.js';
import { appendAnswerGiven, appendQuestionAsked, appendQuestionLogEntry, configureQaTrail } from '../questionsAndAnswers.js';
import { GENERATED_SCHEMA_SETS } from '../../utils/generatedSchemas.js';
import type { UserAnswer } from '../../utils/userAnswers.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261130_vscimpb183_qatrail-')));
let n = 0;
/** A fresh quest folder, `<root>/_ai/quests/q` (the trail is addressed by its `_ai` folder and the quest's id). */
const questFolder = (): string => {
    const dir = path.join(SANDBOX, `ws${++n}`, '_ai', 'quests', 'q');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
};
const files = (folder: string): string[] => {
    const dir = path.join(folder, QA_TRAIL_FOLDER);
    return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
};
const record = (folder: string, name: string): QaTrailRecord => parseQaTrailRecord(fs.readFileSync(path.join(folder, QA_TRAIL_FOLDER, name), 'utf8'))!;
const target = (folder: string, host = 'hosta') => ({ quest: 'q', questFolder: folder, host });

const ajv = new Ajv2020({ allErrors: true, strict: false });
const validate = ajv.compile(JSON.parse(fs.readFileSync(path.join(EXT, 'src', 'config', 'qa-trail.schema.json'), 'utf8')));
/** Valid against the schema; a record read back drops its `file` first. */
const assertValid = (rec: object): void => {
    const { file: _file, ...plain } = rec as { file?: string };
    assert.ok(validate(plain), JSON.stringify(validate.errors));
};

after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));
afterEach(() => configureQaTrail({}));

const ASKED = Date.UTC(2026, 10, 30, 9, 15, 7);

describe('the Q&A trail', () => {
    test('QATR-1: the file name', () => {
        const t = new Date(2026, 10, 30, 9, 5, 7);
        assert.equal(qaTrailTimestamp(t), '20261130_090507');
        assert.equal(qaTrailFileName(t, 'Which way? (a) left, (b) right', 'question'), '20261130_090507_Which-way-a-left-b-right.qa.yaml');
        assert.equal(qaTrailFileName(t, 'Größe prüfen', 'question'), '20261130_090507_Grosse-prufen.qa.yaml');
        assert.equal(qaTrailFileName(t, '???', 'answer'), '20261130_090507_answer.qa.yaml');
        const long = qaTrailFileName(t, 'x'.repeat(59) + ' yyyy', 'question');
        assert.equal(long, `20261130_090507_${'x'.repeat(59)}.qa.yaml`, 'at most 60 characters, no trailing -');
        assert.equal(qaTrailFileName(t, 'a', 'question', 2), '20261130_090507_a-2.qa.yaml');
        // A taken name gets -2: one writer per file, never over another file.
        const folder = questFolder();
        const draft = { id: 'q-1', kind: 'question' as const, quest: 'q', host: 'h', run: 'default', tool: 't', time: t.toISOString(), title: 'Same' };
        writeQaTrailRecord(folder, draft);
        writeQaTrailRecord(folder, { ...draft, id: 'q-2' });
        assert.deepEqual(files(folder), ['20261130_090507_Same-2.qa.yaml', '20261130_090507_Same.qa.yaml']);
    });

    test('QATR-2: an ask is written when it opens and completed when it is answered', () => {
        const folder = questFolder();
        configureQaTrail({ todo: () => 'abc1_akya-some-todo' });
        appendQuestionAsked({
            tool: 'tomAi_askUser', requestId: 'r1', title: 'Pick a colour', questions: ['1. Which colour?\n> **❓ Q-1 — colour:** red or blue'],
            choices: ['Red', 'Blue'], askedAt: ASKED, run: 'runA', session: 'idea@runA', queueItemId: 'qi-7',
        }, target(folder));
        const [name] = files(folder);
        assert.match(name, /^\d{8}_\d{6}_Pick-a-colour\.qa\.yaml$/);
        const text = fs.readFileSync(path.join(folder, QA_TRAIL_FOLDER, name), 'utf8');
        assert.match(text, /^# yaml-language-server: \$schema=.*\.tom\/json-schema\/ai\/qa-trail\.schema\.json\n/);
        const open = record(folder, name);
        assert.deepEqual(
            { ...open },
            {
                format: 'tom-qa-trail', formatVersion: 1, id: 'q-r1', kind: 'question', status: 'open', quest: 'q', host: 'hosta',
                run: 'runA', session: 'idea@runA', todo: 'abc1_akya-some-todo', queueItem: 'qi-7', tool: 'tomAi_askUser',
                time: new Date(ASKED).toISOString(), title: 'Pick a colour',
                questions: ['1. Which colour?\n> **❓ Q-1 — colour:** red or blue'], choices: ['Red', 'Blue'],
            },
        );
        assertValid(open);
        appendQuestionLogEntry({
            tool: 'tomAi_askUser', requestId: 'r1', title: 'Pick a colour', questions: open.questions!, choices: ['Red', 'Blue'],
            answer: '1. Blue', source: 'telegram', askedAt: ASKED, answeredAt: ASKED + 60_000, run: 'runA', outcome: 'Moved to phase2/review',
        }, target(folder));
        assert.deepEqual(files(folder), [name], 'completed in the same file');
        const done = record(folder, name);
        assert.equal(done.status, 'answered');
        assert.deepEqual(done.answer, { text: '1. Blue', by: 'telegram', at: new Date(ASKED + 60_000).toISOString(), outcome: 'Moved to phase2/review' });
        assert.equal(done.todo, 'abc1_akya-some-todo', 'the rest stays');
        assertValid(done);
        // A timed-out ask is closed.
        appendQuestionAsked({ tool: 'tomAi_askUserPicker', requestId: 'r2', questions: [], askedAt: ASKED + 1000 }, target(folder));
        appendQuestionLogEntry({ tool: 'tomAi_askUserPicker', requestId: 'r2', questions: [], answer: 'fallback prompt', source: 'timeout', askedAt: ASKED + 1000, answeredAt: ASKED + 5000 }, target(folder));
        const picker = readQaTrail(folder).find((r) => r.id === 'q-r2')!;
        assert.equal(picker.status, 'closed');
        assert.equal(picker.title, 'tomAi_askUserPicker', 'a picker without a title is named by its tool');
        assert.equal(picker.answer!.by, 'timeout');
        assertValid(picker);
    });

    test('QATR-3: an MD Browser ask keeps its document', () => {
        const folder = questFolder();
        const doc = '# Review\n\n> **❓ R-1 — scope:** keep it?\n> **Answer:**\n';
        appendQuestionAsked({ tool: 'tomAi_askInMdBrowser', requestId: 'm1', title: 'Review round 1', questions: ['ideas/x/review.md'], choices: ['Finish review round'], askedAt: ASKED, document: { path: 'ideas/x/review.md', text: doc } }, target(folder));
        appendQuestionLogEntry({
            tool: 'tomAi_askInMdBrowser', requestId: 'm1', title: 'Review round 1', questions: ['ideas/x/review.md'], answer: 'Finish review round',
            source: 'vscode', askedAt: ASKED, answeredAt: ASKED + 1, outcome: 'Review confirmed; the next step\'s prompt is queued.',
            document: { path: 'ideas/x/review.md', text: doc.replace('**Answer:**', '**Answer:** yes') },
        }, target(folder));
        const [r] = readQaTrail(folder);
        assert.deepEqual(r.document, { path: 'ideas/x/review.md', text: doc, answeredText: doc.replace('**Answer:**', '**Answer:** yes') });
        assert.equal(r.answer!.outcome, 'Review confirmed; the next step\'s prompt is queued.');
    });

    test('QATR-4: a resolution without an open file is written whole', () => {
        const folder = questFolder();
        appendQuestionLogEntry({ tool: 'message to a running prompt', title: 'Written from queue item qi-1 into session default', questions: [], answer: 'Stop after this step', source: 'queue item', askedAt: ASKED, answeredAt: ASKED }, target(folder));
        const [r] = readQaTrail(folder);
        assert.equal(r.kind, 'question');
        assert.equal(r.status, 'answered');
        assert.equal(r.answer!.text, 'Stop after this step');
        assertValid(r);
    });

    test('QATR-5: an answer of tomAi_answerUser', () => {
        const folder = questFolder();
        const a: UserAnswer = {
            id: 'ans1', at: new Date(ASKED).toISOString(), windowId: 'w', quest: 'q', run: 'default', session: 'default', queueItemId: 'qi-2',
            title: 'Why is the build slow?', question: 'Why is it slow?', answer: 'Because of **x**.',
            suggestedPrompts: [{ label: 'Next', text: 'Do the next step' }],
            suggestedTodos: [{ quest: 'q', todo: { id: 'x1_akya-follow-up', title: 'Follow up' } }],
            read: false, filedBy: { todo: 'run1_akya-the-todo' },
        };
        appendAnswerGiven(a, target(folder));
        const [name] = files(folder);
        assert.match(name, /_Why-is-the-build-slow\.qa\.yaml$/);
        const r = record(folder, name);
        assert.equal(r.kind, 'answer');
        assert.equal(r.status, 'given');
        assert.equal(r.todo, 'run1_akya-the-todo');
        assert.equal(r.queueItem, 'qi-2');
        assert.equal(r.userQuestion, 'Why is it slow?');
        assert.equal(r.text, 'Because of **x**.');
        assert.deepEqual(r.suggestedPrompts, [{ label: 'Next', text: 'Do the next step' }]);
        assert.deepEqual(r.suggestedTodos, ['q/x1_akya-follow-up — Follow up']);
        assertValid(r);
    });

    test('QATR-6: a second machine\'s file is never touched', () => {
        const folder = questFolder();
        // hostb asked r9 (its file came in through git); this host answers an ask of the same id.
        appendQuestionAsked({ tool: 'tomAi_askUser', requestId: 'r9', title: 'Theirs', questions: ['?'], askedAt: ASKED }, target(folder, 'hostb'));
        const [theirs] = files(folder);
        const before = fs.readFileSync(path.join(folder, QA_TRAIL_FOLDER, theirs), 'utf8');
        appendQuestionLogEntry({ tool: 'tomAi_askUser', requestId: 'r9', title: 'Theirs', questions: ['?'], answer: 'mine', source: 'vscode', askedAt: ASKED, answeredAt: ASKED + 1 }, target(folder, 'hosta'));
        assert.equal(fs.readFileSync(path.join(folder, QA_TRAIL_FOLDER, theirs), 'utf8'), before, 'hostb\'s file is unchanged');
        assert.equal(files(folder).length, 2, 'this host wrote its own');
        // Pruning counts and deletes this host's files only.
        assert.equal(pruneQaTrail(folder, 'hosta', 1), 0);
        writeQaTrailRecord(folder, { id: 'q-z', kind: 'question', quest: 'q', host: 'hosta', run: 'default', tool: 't', time: new Date(ASKED + 9000).toISOString(), title: 'Later' }, { maxFiles: 1 });
        assert.ok(fs.existsSync(path.join(folder, QA_TRAIL_FOLDER, theirs)), 'hostb\'s file stays');
        assert.deepEqual(readQaTrail(folder).map((r) => `${r.host}:${r.id}`).sort(), ['hosta:q-z', 'hostb:q-r9']);
    });

    test('QATR-7: past the limit the host\'s oldest files go', () => {
        const folder = questFolder();
        configureQaTrail({ maxFiles: () => 3 });
        for (let i = 0; i < 5; i++) {
            appendQuestionAsked({ tool: 'tomAi_askUser', requestId: `p${i}`, title: `Ask ${i}`, questions: ['?'], askedAt: ASKED + i * 1000 }, target(folder));
        }
        assert.deepEqual(readQaTrail(folder).map((r) => r.id), ['q-p2', 'q-p3', 'q-p4']);
    });

    test('QATR-8: the reader lists every host\'s records oldest first', () => {
        const folder = questFolder();
        appendQuestionAsked({ tool: 'tomAi_askUser', requestId: 'b', title: 'Second', questions: ['?'], askedAt: ASKED + 2000 }, target(folder, 'hostb'));
        appendQuestionAsked({ tool: 'tomAi_askUser', requestId: 'a', title: 'First', questions: ['?'], askedAt: ASKED }, target(folder));
        fs.writeFileSync(path.join(folder, QA_TRAIL_FOLDER, 'notes.qa.yaml'), 'just: text\n');
        const all = readQaTrail(folder);
        assert.deepEqual(all.map((r) => [r.id, r.host]), [['q-a', 'hosta'], ['q-b', 'hostb']], 'a file that is no record is skipped');
        for (const r of all) { assert.ok(r.file.endsWith('.qa.yaml')); assertValid(r); }
    });

    test('QATR-11: records of the same second in the order they were written', () => {
        const folder = questFolder();
        const draft = { kind: 'question' as const, quest: 'q', host: 'hosta', run: 'default', tool: 't', time: new Date(ASKED).toISOString(), title: 'Same' };
        const ids = Array.from({ length: 11 }, (_, i) => `q-s${i + 1}`);
        const names = ids.map((id) => path.basename(writeQaTrailRecord(folder, { ...draft, id })));
        assert.deepEqual(names.slice(0, 3).map((n) => n.replace(/^.*_/, '')), ['Same.qa.yaml', 'Same-2.qa.yaml', 'Same-3.qa.yaml']);
        assert.deepEqual(readQaTrail(folder).map((r) => r.id), ids, 'listed as written: the first, then -2 … -10, -11');
        assert.equal(pruneQaTrail(folder, 'hosta', 9), 2);
        assert.deepEqual(readQaTrail(folder).map((r) => r.id), ids.slice(2), 'the limit removes the first written first');
    });

    test('QATR-9: the schema is generated into .tom and activation configures the trail', () => {
        const ai = GENERATED_SCHEMA_SETS.find((s) => s.folder === 'json-schema/ai')!;
        assert.ok(ai.files.some((f) => f.name === 'qa-trail.schema.json' && f.source === 'out/config/qa-trail.schema.json'));
        const ext = fs.readFileSync(path.join(EXT, 'src', 'extension.ts'), 'utf8');
        assert.match(ext, /configureQaTrail\(\{\s*maxFiles: \(\) => compactTrailMaxEntries\(TomAiConfiguration\.instance\.getTrail\(\)\)/);
        assert.match(ext, /todo: \(\) => currentTodoFiledBy\(\)\.todo/);
    });

    test('QATR-10: the schema line resolves from the real file, to the root\'s schema', () => {
        // home/.tom (a .tom above the root, as ~/.tom) › home/root/.tom/tom_root.yaml › home/root/_ai (the real clone),
        // and home/root/ws/_ai a mount of it (a workspace folder's symlink).
        const home = path.join(SANDBOX, 'home10');
        const root = path.join(home, 'root');
        fs.mkdirSync(path.join(home, '.tom'), { recursive: true });
        fs.mkdirSync(path.join(root, '.tom', 'json-schema', 'ai'), { recursive: true });
        fs.writeFileSync(path.join(root, '.tom', 'tom_root.yaml'), 'root: true\n');
        fs.writeFileSync(path.join(root, '.tom', 'json-schema', 'ai', 'qa-trail.schema.json'), '{}\n');
        fs.mkdirSync(path.join(root, '_ai', 'quests', 'qx'), { recursive: true });
        fs.mkdirSync(path.join(root, 'ws'), { recursive: true });
        fs.symlinkSync(path.join('..', '_ai'), path.join(root, 'ws', '_ai'));
        const throughMount = path.join(root, 'ws', '_ai', 'quests', 'qx');
        const file = writeQaTrailRecord(throughMount, { id: 'q-10', kind: 'question', quest: 'qx', host: 'h', run: 'default', tool: 't', time: new Date(ASKED).toISOString(), title: 'Ten' });
        const line = fs.readFileSync(file, 'utf8').split('\n')[0];
        assert.equal(line, '# yaml-language-server: $schema=../../../../.tom/json-schema/ai/qa-trail.schema.json');
        const realDir = path.join(root, '_ai', 'quests', 'qx', QA_TRAIL_FOLDER);
        assert.ok(fs.existsSync(path.resolve(realDir, line.replace(/^.*\$schema=/, ''))), 'it resolves from the real file');
        // A `.tom` between the file and the root that marks no root (a quest's own) is passed over.
        fs.mkdirSync(path.join(root, '_ai', 'quests', 'qx', '.tom'), { recursive: true });
        assert.equal(qaTrailSchemaLine(path.join(throughMount, QA_TRAIL_FOLDER)), line);
    });
});
