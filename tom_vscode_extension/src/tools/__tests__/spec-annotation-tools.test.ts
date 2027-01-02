/**
 * The TomSpecs review-annotation tools (vscannot1): questions, reviewer comments
 * and inline marks in content values, read and edited through the runtime's
 * SpecReviewAnnotations (SOM §11.9). Every test works on one value holding all
 * three kinds: two comments (one without an id), an open question with a
 * recommended option, and two inline marks.
 *
 *   SA-1  tomAi_specAnnotations lists comments (id, author, text, the paragraph before), questions (topic,
 *         options, recommended, answer, open) and marks (M-<n>, kind, old / new text, authors and votes) with counts and the
 *         marks revision; `kinds`, `openOnly` and `path` narrow it; a path that does not resolve is refused
 *   SA-2  insertComment after a paragraph: the next free id (or the one given), the author and the change time
 *         (SOM §11.9.10; the listing answers it as `changedAt`); dryRun
 *         writes nothing and returns the diff; a stale expectedRevision, a missing paragraph and a path
 *         that is no value are refused, the file unchanged
 *   SA-3  insertQuestion after a paragraph or directly after a comment: the recommended option bold
 *   SA-4  setAnswer answers a question, "" reopens it; an unknown question id is refused
 *   SA-5  editComment replaces a comment's text, its id and author kept, the change time the edit's
 *   SA-6  assignCommentIds gives the comment without an id the next one
 *   SA-7  resolveAnnotation removes a comment (a qualified id `SBP C-3` too) or a question
 *   SA-8  decideMarks: one mark by id at the marks revision; a stale marks revision is refused; `all`
 *         accepts or rejects every mark under a path
 *   SA-9  tomAi_specRender withoutAnnotations: the document as it reads with every mark accepted and
 *         every comment and question removed; the file unchanged (not timed: it starts the bundled tomspecs, whose
 *         start-up stretches under the full suite's load; the render's entry of record is `tomAi_specRender:typical`)
 *   SA-10 tomAi_specApplyEdits runs the annotation ops in one write
 *   SA-11 a Markdown document: the same tools, saved as Markdown
 *   SA-12 the reader is on the MCP read-only floor, every writer needs approval
 *   SA-13 removeAllAnnotations (vscannot3): every mark accepted, every comment and question removed, the
 *         counts before answered as `removed`; dryRun writes nothing; also a batch op
 *   SA-14 a marked write (vscannot3): setContent / setFormField with `marked: true` write the new text as
 *         marks against the old (accept all gives the new text, reject all the old); a second marked edit
 *         updates the mark instead of nesting one; a typed or enum value its type cannot read is refused
 *         (`wrongValue`), nothing written; the batch ops take `marked` too
 *   SA-15 tomAi_specExtractAnswers (vscannot3): the answered questions and comments as answers.md, the
 *         open questions and marks on request, counts per document and in total, a subtree by `path`, two
 *         documents in the order given, labelled by file name; writes nothing; on the read-only floor
 *   SA-16 tomAi_specWriteAnswers (vscannot3): writes answers.md (folders created), unchanged is not
 *         rewritten, other text is refused without `overwrite`, dryRun returns the diff and writes nothing
 *   SA-17 the counts across a folder (vscimpa13): `dir` instead of `file` answers per document — file, root,
 *         counts, findings — and the totals, no lists; the search's truncation and stoppedBy are passed on;
 *         `file` and `dir` together, or neither, are refused
 *   SA-18 a text anchor instead of a paragraph number (vscimpa14): `afterTextStart` (the paragraph that begins with
 *         it, trimmed, case-sensitive) and `afterTextContains` (anywhere in it) on insertComment, insertQuestion and
 *         their batch ops, matched against the runtime's paragraph listing without the annotation blocks; no match
 *         is refused (`anchorNotFound`), more than one (`anchorAmbiguous`) with the candidates; one anchor only
 *   SA-19 comments on changes (SOM §11.9.3): tomAi_specCommentChange writes a change comment quoting the change
 *         and answers its id; the listing links them (commentId / changeId / quotedChange); a second comment, a
 *         mark that is not a change and an empty text are refused; tomAi_specEditMarkComment keeps the quote;
 *         deciding the change records the outcome in the quote; both are batch ops of tomAi_specApplyEdits;
 *         each write records its change time after the comment
 *   SA-20 an agent signs what it writes: insertComment and commentChange without `author` (single tools and
 *         batch ops) are signed with the deps' agentAuthor (`agent_<role>`); a given author is kept; without
 *         agentAuthor they stay unsigned (SA-2); editing a signed change comment keeps its author
 *   SA-21 the user's review member id is the default author of answers; a marked change is the agent's
 *         (`agent_<role>`, the deps' agentAuthor), also with a member id set; a given author is kept, '' none
 *   SA-22 a given change time (`at`, SOM §11.9.10): insertComment, insertQuestion, setAnswer, editComment,
 *         commentChange, editMarkComment and a marked setContent record it (single tools and batch ops); the
 *         listing answers a question's header time as `changedAt` beside `answerChangedAt`; a malformed time is
 *         refused and nothing is written
 *   SA-23 typed and headline marks (SOM §11.9.3): a marked enum write and a marked count read as their old
 *         values (tomAi_specGetSection) and validate clean until accepted, then as the new values; a number
 *         given as a number is written as the text its type reads; a marked headline is listed under
 *         `@headline`, rejected gives the old headline back, accepted the new one; setHeadline is a batch op
 *         with `marked`
 *   SA-24 tomAi_specRemoveAllAnnotations on Tom UAM's XDS as it stood with 35 marked headlines
 *         (tom_uam 22fb102) leaves no mark, in a headline or anywhere else
 *   SA-25 a marked write is marked throughout or refused (tomuamgthree1): a difference inside fenced code is refused
 *         (`markInexact`), nothing written, in a batch the whole batch; setContent, setFormField and a batch sign
 *         `agent_<role>` by default
 *   SA-26 marks stay outside the reading notation: a change of the id in a citation `(-> FR-64)` that word marks
 *         would cross is marked as a whole-line substitution (list markers outside), validates without
 *         `markAcrossNotation`, accepts to the new text and rejects to the old
 *   SA-27 a narrative section's own text (DRM `FEPR > FESTMA > matrixNarrative`): tomAi_specGetSection shows it as
 *         the section's value; insertQuestion and insertComment write into it by the section's path; a form is
 *         still named with `field`
 */

import test, { before, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
import { withTiming } from './_timing.js';
import { withoutChangeTimes } from './_reviewTimes.js';
installVscodeStub({});

import { SomModelService } from '../../services/som-model-service.js';
import { SomDocumentStore } from '../../services/som-document-store.js';
import type { SpecToolDeps } from '../spec-tool-common.js';
import { specCreateDocumentImpl, specSetContentImpl, specApplyEditsImpl, specSetHeadlineImpl } from '../spec-edit-tools.js';
import { specGetSectionImpl } from '../spec-tools.js';
import { execFileSync } from 'child_process';
import {
    SPEC_ANNOTATION_TOOLS,
    specAnnotationsImpl,
    specAssignCommentIdsImpl,
    specDecideMarksImpl,
    specEditCommentImpl,
    specInsertCommentImpl,
    specInsertQuestionImpl,
    specResolveAnnotationImpl,
    specSetAnswerImpl,
    notationCrossings,
} from '../spec-annotation-tools.js';
import { applyInlineMarksText } from 'tom_som_typescript_runtime';
import { specRenderImpl } from '../spec-validate-tools.js';
import { specCommentChangeImpl, specEditMarkCommentImpl, specRemoveAllAnnotationsImpl } from '../spec-annotation-tools.js';
import { SPEC_ANSWERS_TOOLS, answersLabel, specExtractAnswersImpl, specWriteAnswersImpl } from '../spec-answers-tools.js';
import { specSetFormFieldImpl } from '../spec-edit-tools.js';
import { READ_ONLY_TOOLS } from '../tool-executors.js';
import { subtreeOf } from '../../services/som-spec-validation.js';

const SAMPLES = path.resolve(__dirname, '..', '..', '..', '..', '..', 'ai_build', 'tom_som_dart_v0', 'documents');
const MERIDIAN_YAML = fs.readFileSync(path.join(SAMPLES, 'meridian_order_management.tomspecs.yaml'), 'utf8');

/** The value every test annotates. Paragraphs: 0 text, 1 comment C-3, 2 marks, 3 question, 4 text, 5 comment without id. */
const VALUE = 'SBP/content';
const ANNOTATED = [
    'The order system replaces the spreadsheets.',
    '',
    '> ⬆️ **C-3** (Bob): What about returns?',
    '',
    'Orders are {++ always ++} kept {~~ two ~> three ~~} years.',
    '',
    '> **❓ BQ-01 — retention:** How long are orders kept?',
    '> - (a) one year',
    '> - **(b)** three years',
    '> **Answer:**',
    '',
    'Invoices go to finance.',
    '',
    '> ⬆️ (Ann): Which finance system?',
].join('\n');

const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-annot-'));
const service = SomModelService.instance;
const deps: SpecToolDeps = { wsRoot: ws, store: new SomDocumentStore(service), service };
let meridianScopeText: string | undefined;
/**
 * Meridian's `introductionAndScope` alone (the requirements FR, the summary SYSCL), the text of every test that marks
 * those places: a write there costs about a quarter of one on the whole sample. Made once per file (testtiming10).
 */
function meridianScope(): string {
    if (meridianScopeText === undefined) {
        const source = path.join(ws, 'meridian-source.tomspecs.yaml');
        fs.writeFileSync(source, MERIDIAN_YAML);
        const loaded = deps.store.load(source);
        meridianScopeText = deps.store.render({ ...loaded, document: subtreeOf(loaded.document, 'SBP/introductionAndScope') }, { stamp: loaded.stamp });
    }
    return meridianScopeText;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = async (impl: (d: SpecToolDeps, i: any) => Promise<string>, input: object): Promise<Json> => JSON.parse(await impl(deps, input));
const read = (name: string): string => fs.readFileSync(path.join(ws, name), 'utf8');

let counter = 0;
/** The text of a small Solution Blueprint holding only the annotated value, written once (testtiming4). */
let annotatedText: string | undefined;
/**
 * A fresh copy of a small Solution Blueprint whose root content holds the annotated value. Small, not Meridian: the
 * tests that use it touch only that value, and every write on the 124 KB sample costs six times the CPU of one on
 * this. The document is made once through the tools; each test gets its own copy of the text.
 */
async function annotated(): Promise<string> {
    if (annotatedText === undefined) {
        const base = 'annotated-base.tomspecs.yaml';
        const made = await run(specCreateDocumentImpl, { file: base, root: 'SBP' });
        assert.equal(made.ok, true, JSON.stringify(made));
        const set = await run(specSetContentImpl, { file: base, path: VALUE, text: ANNOTATED });
        assert.equal(set.ok, true, JSON.stringify(set));
        annotatedText = read(base);
    }
    const file = `a${++counter}.tomspecs.yaml`;
    fs.writeFileSync(path.join(ws, file), annotatedText);
    return file;
}
const list = async (file: string, extra: object = {}): Promise<Json> => run(specAnnotationsImpl, { file, ...extra });

describe('TomSpecs annotation tools', () => {
    before(() => { void service.model; void service.metaTree('SBP'); });

    test('SA-1: listing', async () => {
        const file = await annotated();
        const r = JSON.parse(await withTiming('tomAi_specAnnotations:typical', () => specAnnotationsImpl(deps, { file })));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual(r.counts, { questions: 1, openQuestions: 1, answeredQuestions: 0, comments: 2, marks: 2, unresolvedQuestions: 0, conflicts: 0, openConflicts: 0 });
        assert.match(r.marksRevision, /^[0-9a-f]{16}$/);
        assert.equal(r.document.root, 'SBP');
        const [c3, ann] = r.comments;
        assert.deepEqual([c3.id, c3.qualifiedId, c3.author, c3.text, c3.context, c3.path, c3.line], ['C-3', 'SBP C-3', 'Bob', 'What about returns?', 'The order system replaces the spreadsheets.', VALUE, 2]);
        assert.deepEqual([ann.id, ann.author, ann.text], [null, 'Ann', 'Which finance system?']);
        const q = r.questions[0];
        assert.deepEqual([q.id, q.topic, q.open, q.answer, q.recommended], ['BQ-01', 'retention', true, '', 'b']);
        assert.deepEqual(q.options.map((o: Json) => [o.letter, o.text, o.bold]), [['a', 'one year', false], ['b', 'three years', true]]);
        assert.deepEqual(r.marks.map((m: Json) => [m.id, m.markKind, m.oldText, m.newText]), [['M-1', 'insertion', '', 'always'], ['M-2', 'substitution', 'two', 'three']]);
        assert.deepEqual(r.marks.map((m: Json) => [m.authors, m.votes]), [[[], []], [[], []]], 'the team form: authors and votes, here none (qrfix10)');
        const attributed = await annotated();
        await run(specSetContentImpl, { file: attributed, path: VALUE, text: ANNOTATED.replace('{~~ two ~> three ~~}', '{~~ two ~> three ~~}{@alice +bob}') });
        assert.deepEqual((await list(attributed)).marks.map((m: Json) => [m.id, m.authors, m.votes]),
            [['M-1', [], []], ['M-2', ['alice'], [{ member: 'bob', vote: 'accept' }]]], 'a mark\'s author and votes are listed');

        const onlyQuestions = await list(file, { kinds: ['question'] });
        assert.deepEqual([onlyQuestions.comments.length, onlyQuestions.questions.length, onlyQuestions.marks.length], [0, 1, 0]);
        assert.equal((await list(file, { openOnly: true })).questions.length, 1);
        const elsewhere = await list(file, { path: 'SBP/introductionAndScope' });
        assert.deepEqual(elsewhere.counts, { questions: 0, openQuestions: 0, answeredQuestions: 0, comments: 0, marks: 0, unresolvedQuestions: 0, conflicts: 0, openConflicts: 0 }, 'nothing under another subtree');
        assert.equal((await list(file, { path: 'SBP/nope' })).code, 'unresolvedPath');
    });

    test('SA-2: inserting a comment', async () => {
        const file = await annotated();
        const before = read(file);
        const since = new Date();
        const dry = await run(specInsertCommentImpl, { file, path: VALUE, afterParagraph: 4, text: 'Finance means SAP?', author: 'Eve', dryRun: true });
        assert.equal(dry.ok, true, JSON.stringify(dry));
        assert.equal(dry.written, false);
        assert.equal(dry.id, 'C-4', 'the next free id');
        assert.match(withoutChangeTimes(dry.diff, since), /^\+\s*> ⬆️ \*\*C-4\*\* \(Eve, <time>\): Finance means SAP\?/m);
        assert.equal(read(file), before, 'a dry run writes nothing');

        const revision = (await list(file)).document.revision;
        const r = JSON.parse(await withTiming('tomAi_specInsertComment:typical', () =>
            specInsertCommentImpl(deps, { file, path: VALUE, afterParagraph: 0, text: 'Which spreadsheets?', id: 'C-10', expectedRevision: revision })));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.id, 'C-10');
        assert.equal(r.counts.comments, 3);
        const c10 = (await list(file)).comments.find((c: Json) => c.id === 'C-10');
        assert.equal(c10.context, 'The order system replaces the spreadsheets.');
        assert.equal(c10.author, null);
        assert.equal(withoutChangeTimes(String(c10.changedAt), since), '<time>', 'the listing answers the change time');
        assert.equal((await list(file)).comments.find((c: Json) => c.id === 'C-3').changedAt, null, 'a comment written without one');

        const now = read(file);
        assert.equal((await run(specInsertCommentImpl, { file, path: VALUE, afterParagraph: 0, text: 'x', expectedRevision: 'stale' })).code, 'revisionConflict');
        assert.equal((await run(specInsertCommentImpl, { file, path: VALUE, afterParagraph: 40, text: 'x' })).code, 'annotationRefused');
        assert.equal((await run(specInsertCommentImpl, { file, path: 'SBP/introductionAndScope', afterParagraph: 0, text: 'x' })).code, 'wrongKind');
        assert.equal((await run(specInsertCommentImpl, { file, path: 'SBP/nope', afterParagraph: 0, text: 'x' })).code, 'unresolvedPath');
        assert.equal(read(file), now, 'refusals write nothing');
    });

    test('SA-3: inserting a question', async () => {
        const file = await annotated();
        const question = { id: 'BQ-02', topic: 'returns', text: 'Are returns in scope?', options: ['(a) no', '(b) yes, within 30 days'], recommended: 'b' };
        const since = new Date();
        const r = JSON.parse(await withTiming('tomAi_specInsertQuestion:typical', () =>
            specInsertQuestionImpl(deps, { file, afterComment: 'C-3', question })));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.match(withoutChangeTimes(read(file), since), /\*\*❓ BQ-02 \(<time>\) — returns:\*\* Are returns in scope\?/, 'the header carries the change time');
        assert.match(read(file), /- \*\*\(b\)\*\* yes, within 30 days/, 'the recommended option is bold');
        const qs = (await list(file)).questions;
        assert.deepEqual(qs.map((q: Json) => q.id), ['BQ-02', 'BQ-01'], 'directly after the comment, before the marks paragraph');
        assert.equal(qs[0].recommended, 'b');

        const after = await run(specInsertQuestionImpl, { file, path: VALUE, afterParagraph: -1, question: { id: 'BQ-03', topic: 'start', text: 'First?' } });
        assert.equal(after.ok, true, JSON.stringify(after));
        assert.equal((await list(file)).questions[0].id, 'BQ-03', 'at the start of the value');
        assert.equal((await run(specInsertQuestionImpl, { file, question })).code, 'invalidInput', 'neither a comment nor a paragraph');
        assert.equal((await run(specInsertQuestionImpl, { file, afterComment: 'C-99', question })).code, 'annotationRefused');
    });

    test('SA-4: answering', async () => {
        const file = await annotated();
        const r = JSON.parse(await withTiming('tomAi_specSetAnswer:typical', () => specSetAnswerImpl(deps, { file, questionId: 'BQ-01', answer: '(b) for audit reasons' })));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual([r.counts.openQuestions, r.counts.answeredQuestions], [0, 1]);
        const q = (await list(file)).questions[0];
        assert.deepEqual([q.open, q.answer, q.answerLetter], [false, '(b) for audit reasons', 'b']);
        await run(specSetAnswerImpl, { file, questionId: 'BQ-01', answer: '' });
        assert.equal((await list(file)).questions[0].open, true, '"" reopens it');
        assert.equal((await run(specSetAnswerImpl, { file, questionId: 'BQ-99', answer: 'x' })).code, 'annotationRefused');
    });

    test('SA-5: editing a comment', async () => {
        const file = await annotated();
        const since = new Date();
        const r = JSON.parse(await withTiming('tomAi_specEditComment:typical', () => specEditCommentImpl(deps, { file, commentId: 'C-3', text: 'What about returns and refunds?' })));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.match(withoutChangeTimes(read(file), since), /> ⬆️ \*\*C-3\*\* \(Bob, <time>\): What about returns and refunds\?/);
    });

    test('SA-6: assigning comment ids', async () => {
        const file = await annotated();
        const r = JSON.parse(await withTiming('tomAi_specAssignCommentIds:typical', () => specAssignCommentIdsImpl(deps, { file })));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual(r.assigned, ['C-4']);
        assert.deepEqual((await list(file)).comments.map((c: Json) => c.id), ['C-3', 'C-4']);
        assert.deepEqual((await run(specAssignCommentIdsImpl, { file })).assigned, [], 'nothing left to assign');
    });

    test('SA-7: resolving', async () => {
        const file = await annotated();
        const r = JSON.parse(await withTiming('tomAi_specResolveAnnotation:typical', () => specResolveAnnotationImpl(deps, { file, id: 'SBP C-3' })));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.counts.comments, 1);
        await run(specResolveAnnotationImpl, { file, id: 'BQ-01' });
        const after = await list(file);
        assert.deepEqual([after.counts.questions, after.counts.comments, after.counts.marks], [0, 1, 2]);
        assert.doesNotMatch(read(file), /What about returns|How long are orders kept/);
        assert.equal((await run(specResolveAnnotationImpl, { file, id: 'C-77' })).code, 'annotationRefused');
    });

    // Mark ids are the runtime's `M-<n>`, not camelCase keys.
    /* eslint-disable @typescript-eslint/naming-convention */
    test('SA-8: deciding marks', async () => {
        const file = await annotated();
        const { marksRevision } = await list(file);
        const r = JSON.parse(await withTiming('tomAi_specDecideMarks:typical', () =>
            specDecideMarksImpl(deps, { file, decisions: { 'M-2': 'accept' }, marksRevision })));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual(r.applied.map((a: Json) => [a.id, a.decision, a.result]), [['M-2', 'accept', 'three']]);
        assert.match(read(file), /Orders are \{\+\+ always \+\+\} kept three years\./, 'one mark decided, the other left');
        assert.equal((await run(specDecideMarksImpl, { file, decisions: { 'M-1': 'accept' }, marksRevision })).code, 'annotationRefused', 'the marks revision moved on');

        const all = await run(specDecideMarksImpl, { file, all: 'reject', path: 'SBP' });
        assert.equal(all.ok, true, JSON.stringify(all));
        assert.equal(all.applied.length, 1);
        assert.match(read(file), /Orders are kept three years\./);
        assert.equal((await run(specDecideMarksImpl, { file })).code, 'invalidInput', 'decisions or all');
    });

    /* eslint-enable @typescript-eslint/naming-convention */

    test('SA-9: rendering without annotations', async () => {
        const file = await annotated();
        const before = read(file);
        // Not timed: this call starts the bundled tomspecs (see the header); `tomAi_specRender:typical` is timed in-process.
        const r = JSON.parse(await specRenderImpl(deps, { file, withoutAnnotations: true }));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.match(r.markdown, /Orders are always kept three years\./, 'marks accepted');
        assert.doesNotMatch(r.markdown, /⬆️|❓|\{\+\+|\{~~/, 'no comment, question or mark');
        assert.equal(read(file), before);
        assert.match((await run(specRenderImpl, { file })).markdown, /⬆️ \*\*C-3\*\*/, 'without the flag the annotations stay');
    });

    test('SA-10: annotation ops in one batch', async () => {
        const file = await annotated();
        const r = await run(specApplyEditsImpl, {
            file,
            edits: [
                { op: 'setAnswer', questionId: 'BQ-01', answer: '(b)' },
                { op: 'insertComment', path: VALUE, afterParagraph: 0, text: 'Agreed.', author: 'Al' },
                { op: 'assignCommentIds' },
                { op: 'decideMarks', all: 'accept' },
                { op: 'resolveAnnotation', id: 'C-3' },
            ],
        });
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.applied, 5);
        assert.equal(r.results[1].id, 'C-4');
        assert.deepEqual(r.results[2].assigned, ['C-5']);
        const after = await list(file);
        assert.deepEqual([after.counts.answeredQuestions, after.counts.comments, after.counts.marks], [1, 2, 0]);
    });

    test('SA-11: a Markdown document', async () => {
        const file = 'annotated.md';
        assert.equal((await run(specCreateDocumentImpl, { file, root: 'SBP' })).ok, true);
        assert.equal((await run(specSetContentImpl, { file, path: VALUE, text: ANNOTATED })).ok, true);
        assert.equal((await list(file)).counts.comments, 2);
        const since = new Date();
        const r = await run(specSetAnswerImpl, { file, questionId: 'BQ-01', answer: '(a)' });
        assert.equal(r.ok, true, JSON.stringify(r));
        const c = await run(specInsertCommentImpl, { file, path: VALUE, afterParagraph: 4, text: 'Check SAP.' });
        assert.equal(c.id, 'C-4');
        const text = withoutChangeTimes(read(file), since);
        assert.match(text, /^# /m, 'still Markdown');
        assert.match(text, /> \*\*Answer \(<time>\):\*\* \(a\)/, 'the team answer carries the change time');
        assert.match(text, /> ⬆️ \*\*C-4\*\* \(<time>\): Check SAP\./, 'no author: only the change time');
        assert.equal((await list(file)).counts.answeredQuestions, 1, 'reads back from the Markdown');
    });

    test('SA-12: the read-only floor and approval', () => {
        const floor = new Set(READ_ONLY_TOOLS.map((t) => t.name));
        const names = SPEC_ANNOTATION_TOOLS.map((t) => t.name).sort();
        assert.deepEqual(names, [
            'tomAi_specAnnotations', 'tomAi_specAssignCommentIds', 'tomAi_specCommentChange', 'tomAi_specDecideMarks',
            'tomAi_specEditComment', 'tomAi_specEditMarkComment', 'tomAi_specInsertComment', 'tomAi_specInsertQuestion',
            'tomAi_specRemoveAllAnnotations', 'tomAi_specResolveAnnotation', 'tomAi_specSetAnswer',
        ]);
        for (const t of SPEC_ANNOTATION_TOOLS) {
            if (t.name === 'tomAi_specAnnotations') {
                assert.equal(t.readOnly, true);
                assert.ok(floor.has(t.name), 'the reader is on the floor');
            } else {
                assert.equal(t.readOnly, false, t.name);
                assert.equal(t.requiresApproval, true, t.name);
                assert.ok(!floor.has(t.name), `${t.name} writes`);
            }
        }
    });

    test('SA-13: removing every annotation', async () => {
        const file = await annotated();
        const before = read(file);
        const dry = await run(specRemoveAllAnnotationsImpl, { file, dryRun: true });
        assert.equal(dry.ok, true, JSON.stringify(dry));
        assert.equal(dry.written, false);
        assert.deepEqual(dry.removed, { comments: 2, questions: 1, openQuestions: 1, marks: 2, conflicts: 0 });
        assert.match(dry.diff, /^-.*BQ-01/m);
        assert.equal(read(file), before, 'a dry run writes nothing');

        const r = JSON.parse(await withTiming('tomAi_specRemoveAllAnnotations:typical', () => specRemoveAllAnnotationsImpl(deps, { file })));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.written, true);
        assert.equal(r.applied.length, 2, 'both marks accepted');
        assert.deepEqual(r.counts, { questions: 0, openQuestions: 0, answeredQuestions: 0, comments: 0, marks: 0 });
        const value = (await run(specRenderImpl, { file, path: VALUE })).markdown as string;
        assert.match(value, /Orders are always kept three years\./, 'the marks accepted');
        assert.doesNotMatch(value, /C-3|BQ-01|Which finance system/, 'comments and questions gone');
        assert.match(value, /Invoices go to finance\./, 'the text stays');

        const batched = await annotated();
        const b = await run(specApplyEditsImpl, { file: batched, edits: [{ op: 'removeAllAnnotations' }] });
        assert.equal(b.ok, true, JSON.stringify(b));
        assert.equal(b.results[0].removed.comments, 2);
        assert.equal((await list(batched)).counts.marks, 0);
    });

    test('SA-14: a marked write', async () => {
        const file = `m${++counter}.tomspecs.yaml`;
        fs.writeFileSync(path.join(ws, file), meridianScope());
        assert.equal((await run(specSetContentImpl, { file, path: VALUE, text: 'Orders are kept two years.' })).ok, true);
        const r = JSON.parse(await withTiming('tomAi_specSetContent:marked', () =>
            specSetContentImpl(deps, { file, path: VALUE, text: 'Orders are kept three years.', marked: true })));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual([r.marked, r.exact], [true, true]);
        assert.match(r.value, /\{~~\s*two\s*~>\s*three\s*~~\}/, 'the change is a substitution mark');
        const marks = (await list(file, { kinds: ['mark'] })).marks;
        assert.deepEqual(marks.map((m: Json) => [m.markKind, m.oldText, m.newText]), [['substitution', 'two', 'three']]);

        const again = await run(specSetContentImpl, { file, path: VALUE, text: 'Orders are kept four years.', marked: true });
        assert.equal(again.ok, true, JSON.stringify(again));
        const updated = (await list(file, { kinds: ['mark'] })).marks;
        assert.deepEqual(updated.map((m: Json) => [m.oldText, m.newText]), [['two', 'four']], 'compared from the original: one mark, updated');

        const accepted = await run(specDecideMarksImpl, { file, all: 'accept', dryRun: true });
        assert.match(accepted.diff, /Orders are kept four years\./);
        const rejected = await run(specDecideMarksImpl, { file, all: 'reject', dryRun: true });
        assert.match(rejected.diff, /Orders are kept two years\./);

        const FR1 = 'SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1';
        const desc = await run(specSetFormFieldImpl, { file, path: `${FR1}/FRED`, field: 'description', value: 'The system must keep orders.' });
        assert.equal(desc.ok, true, JSON.stringify(desc));
        const field = await run(specSetFormFieldImpl, { file, path: `${FR1}/FRED`, field: 'description', value: 'The system must archive orders.', marked: true });
        assert.equal(field.ok, true, JSON.stringify(field));
        assert.match(field.value, /\{~~\s*keep\s*~>\s*archive\s*~~\}/);
        assert.equal((await list(file, { kinds: ['mark'], path: FR1 })).marks.length, 1, 'the form field\'s mark is listed');

        const before = read(file);
        const enumField = await run(specSetFormFieldImpl, { file, path: `${FR1}/FREP`, field: 'priority', value: 'never', marked: true });
        assert.equal(enumField.code, 'wrongValue', JSON.stringify(enumField));
        assert.deepEqual(enumField.field.enumValues, ['must', 'should', 'could', 'wontThisTime']);
        const intField = await run(specSetFormFieldImpl, { file, path: 'SBP/introductionAndScope/summary/SYSCL', field: 'estimatedUserCount', value: 'twelve', marked: true });
        assert.equal(intField.code, 'wrongValue', JSON.stringify(intField));
        assert.equal(intField.field.type, 'int');
        const delimiters = await run(specSetFormFieldImpl, { file, path: 'SBP/introductionAndScope/summary/SYSCL', field: 'estimatedUserCount', value: '{~~ 1 ~> 2 ~~}', marked: true });
        assert.equal(delimiters.code, 'wrongValue', 'mark delimiters are not a typed value');
        assert.equal(read(file), before, 'refused: nothing written');

        const batched = await run(specApplyEditsImpl, {
            file,
            edits: [
                { op: 'setContent', path: VALUE, text: 'Orders are kept five years.', marked: true },
                { op: 'setFormField', path: `${FR1}/FRED`, field: 'description', value: 'The system must delete orders.', marked: true },
            ],
        });
        assert.equal(batched.ok, true, JSON.stringify(batched));
        assert.deepEqual(batched.results.map((x: Json) => x.marked), [true, true]);
        assert.deepEqual((await list(file, { kinds: ['mark'] })).marks.map((m: Json) => m.newText).sort(), ['delete', 'five']);
    });

    test('SA-23: typed and headline marks', async () => {
        const file = `m${++counter}.tomspecs.yaml`;
        // The whole sample: the accepted marks leave it valid as a whole (validation.total 0), which the subtree is not.
        fs.writeFileSync(path.join(ws, file), MERIDIAN_YAML);
        const FR1 = 'SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1';
        const SYSCL = 'SBP/introductionAndScope/summary/SYSCL';
        const fieldValue = async (form: string, name: string): Promise<unknown> =>
            (await run(specGetSectionImpl, { file, path: form })).section.fields.find((f: Json) => f.name === name).value;

        // An enum: the marked change reads as the old name until accepted.
        assert.equal((await run(specSetFormFieldImpl, { file, path: `${FR1}/FREP`, field: 'priority', value: 'should' })).ok, true);
        const enumMarked = await run(specSetFormFieldImpl, { file, path: `${FR1}/FREP`, field: 'priority', value: 'could', marked: true });
        assert.equal(enumMarked.ok, true, JSON.stringify(enumMarked));
        assert.deepEqual([enumMarked.marked, enumMarked.exact], [true, true]);
        assert.match(enumMarked.value, /\{~~\s*should\s*~>\s*could\s*~~\}/);
        assert.deepEqual(enumMarked.validation.introduced, [], 'the validator reads the old value: clean before acceptance');
        assert.equal(await fieldValue(`${FR1}/FREP`, 'priority'), 'should', 'read as the old value until accepted');

        // A count: given as a number, written as the text the int reads.
        assert.equal((await run(specSetFormFieldImpl, { file, path: SYSCL, field: 'estimatedUserCount', value: 12 })).ok, true);
        const count = await run(specSetFormFieldImpl, { file, path: SYSCL, field: 'estimatedUserCount', value: 15, marked: true });
        assert.equal(count.ok, true, JSON.stringify(count));
        assert.match(count.value, /\{~~\s*12\s*~>\s*15\s*~~\}/);
        assert.deepEqual(count.validation.introduced, []);
        assert.equal(await fieldValue(SYSCL, 'estimatedUserCount'), 12);

        const typedMarks = (await list(file, { kinds: ['mark'] })).marks;
        assert.deepEqual(typedMarks.map((m: Json) => [m.field, m.markKind, m.oldText, m.newText]).sort(),
            [['estimatedUserCount', 'substitution', '12', '15'], ['priority', 'substitution', 'should', 'could']]);
        const accepted = await run(specDecideMarksImpl, { file, all: 'accept' });
        assert.equal(accepted.ok, true, JSON.stringify(accepted));
        assert.equal(await fieldValue(`${FR1}/FREP`, 'priority'), 'could', 'accepted: the new name');
        assert.equal(await fieldValue(SYSCL, 'estimatedUserCount'), 15, 'accepted: the new number');
        assert.equal(accepted.validation.total, 0);

        // A headline: listed under @headline; rejected gives the old one back, accepted the new one.
        const old = (await run(specGetSectionImpl, { file, path: FR1 })).section.headline as string;
        const headline = await run(specSetHeadlineImpl, { file, path: FR1, headline: 'Order intake', marked: true });
        assert.equal(headline.ok, true, JSON.stringify(headline));
        assert.deepEqual([headline.marked, headline.exact], [true, true]);
        assert.match(headline.headline, /~> Order intake ~~\}/);
        const headlineMarks = (await list(file, { kinds: ['mark'] })).marks;
        assert.deepEqual(headlineMarks.map((m: Json) => [m.path, m.field, m.newText]), [[FR1, '@headline', 'Order intake']]);
        const rejected = await run(specDecideMarksImpl, { file, all: 'reject' });
        assert.equal(rejected.ok, true, JSON.stringify(rejected));
        assert.equal((await run(specGetSectionImpl, { file, path: FR1 })).section.headline, old, 'rejected: the old headline');

        const batched = await run(specApplyEditsImpl, { file, edits: [{ op: 'setHeadline', path: FR1, headline: 'Order intake', marked: true }] });
        assert.equal(batched.ok, true, JSON.stringify(batched));
        assert.equal(batched.results[0].marked, true);
        assert.equal((await run(specDecideMarksImpl, { file, all: 'accept' })).ok, true);
        assert.equal((await run(specGetSectionImpl, { file, path: FR1 })).section.headline, 'Order intake', 'accepted: the new headline');
        assert.equal((await list(file, { kinds: ['mark'] })).marks.length, 0);

        const twoLines = await run(specSetHeadlineImpl, { file, path: FR1, headline: 'Order\nintake', marked: true });
        assert.equal(twoLines.code, 'invalidHeadline', 'a marked headline is one line too');
    });

    const UAM = path.resolve(__dirname, '..', '..', '..', '..', '..', '..', 'tom_uam');
    const XDS_AT = '22fb102:tom_specs/phase3_detailed_specifications/tom_uam.xds.tomspecs.yaml';
    const xdsAt = (): string | null => {
        try {
            return execFileSync('git', ['show', XDS_AT], { cwd: UAM, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
        } catch { return null; }
    };
    test('SA-24: remove-all leaves no headline mark in Tom UAM\'s XDS', { skip: !fs.existsSync(UAM) ? `no tom_uam clone at ${UAM}` : false }, async (t) => {
        const text = xdsAt();
        if (text === null) { t.skip(`tom_uam has no ${XDS_AT}`); return; }
        const file = `xds${++counter}.tomspecs.yaml`;
        fs.writeFileSync(path.join(ws, file), text);
        const before = (await list(file, { kinds: ['mark'], limit: 5000 })).marks as Json[];
        const headlines = before.filter((m) => m.field === '@headline');
        assert.ok(headlines.length >= 35, `the headline marks are listed (${headlines.length})`);
        const r = await run(specRemoveAllAnnotationsImpl, { file });
        assert.equal(r.ok, true, JSON.stringify(r).slice(0, 2000));
        const after = await list(file, { limit: 5000 });
        assert.equal(after.marks.length, 0, 'no mark left');
        assert.doesNotMatch(read(file), /headline: [^\n]*\{(~~|\+\+|--)|\{~~[^\n]*~>/, 'no mark text left in the file');
    });

    test('SA-15: extracting the answers', async () => {
        const file = await annotated();
        await run(specSetAnswerImpl, { file, questionId: 'BQ-01', answer: '(b) as recommended' });
        const before = read(file);
        const r = JSON.parse(await withTiming('tomAi_specExtractAnswers:typical', () => specExtractAnswersImpl(deps, { file })));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual(r.counts, { answered: 1, open: 0, comments: 2, marks: 2, threads: 0 });
        const label = answersLabel(file);
        assert.deepEqual(r.documents.map((d: Json) => [d.label, d.root]), [[label, 'SBP']]);
        assert.deepEqual(r.findings, []);
        const md = r.markdown as string;
        assert.match(md, /^# Answers$/m);
        assert.match(md, new RegExp(`^## ${label.replace('.', '\\.')}$`, 'm'));
        assert.match(md, /^### Answered questions$/m);
        assert.match(md, /BQ-01/);
        assert.match(md, /\(b\) as recommended/);
        assert.match(md, /What about returns\?/);
        assert.doesNotMatch(md, /^### Inline marks$/m, 'marks only on request');
        assert.equal(read(file), before, 'nothing written');

        const withMarks = await run(specExtractAnswersImpl, { file, includeMarks: true, includeOpen: true, title: 'Round 2' });
        assert.match(withMarks.markdown, /^# Round 2$/m);
        assert.match(withMarks.markdown, /^### Inline marks$/m);
        assert.match(withMarks.markdown, /^### Open questions$/m);

        const elsewhere = await run(specExtractAnswersImpl, { file, path: 'SBP/introductionAndScope' });
        assert.deepEqual(elsewhere.counts, { answered: 0, open: 0, comments: 0, marks: 0, threads: 0 });

        const threaded = `t${++counter}.tomspecs.yaml`;
        fs.writeFileSync(path.join(ws, threaded), meridianScope());
        const setThread = await run(specSetContentImpl, {
            file: threaded, path: VALUE,
            text: 'Orders ship in {== two days ==}{>> Business days? <<}{@alice 2026-12-14T10:00+01:00}{>> Yes. <<}{@bob 2026-12-14T11:00+01:00} from {~~ Hamburg ~> Bremen ~~}.',
        });
        assert.equal(setThread.ok, true, JSON.stringify(setThread));
        const threads = await run(specExtractAnswersImpl, { file: threaded });
        assert.equal(threads.counts.threads, 1, 'threads are listed by default');
        assert.match(threads.markdown, /^### Comment threads$/m);
        assert.match(threads.markdown, /^- \*\*Passage:\*\* two days$/m);
        assert.match(threads.markdown, /^ {2}- \*\*alice, 2026-12-14T10:00\+01:00:\*\* Business days\?\n {2}- \*\*bob, 2026-12-14T11:00\+01:00:\*\* Yes\.$/m);
        assert.doesNotMatch(threads.markdown, /Bremen/, 'the change marks stay with includeMarks');
        const noThreads = await run(specExtractAnswersImpl, { file: threaded, includeCommentThreads: false });
        assert.doesNotMatch(noThreads.markdown, /Comment threads/);
        assert.equal((await run(specExtractAnswersImpl, { file, path: 'SBP/nope' })).code, 'unresolvedPath');

        const cla = `cla${++counter}.tomspecs.yaml`;
        assert.equal((await run(specCreateDocumentImpl, { file: cla, root: 'CLA' })).ok, true);
        const claSet = await run(specSetContentImpl, { file: cla, path: 'CLA/content', text: 'The landscape.\n\n> ⬆️ **C-1** (Eve): Which systems?' });
        assert.equal(claSet.ok, true, JSON.stringify(claSet));
        const two = await run(specExtractAnswersImpl, { files: [cla, file] });
        assert.equal(two.ok, true, JSON.stringify(two));
        assert.deepEqual(two.documents.map((d: Json) => [d.label, d.root, d.counts.comments]), [[answersLabel(cla), 'CLA', 1], [label, 'SBP', 2]], 'in the order given');
        assert.equal(two.counts.comments, 3, 'the total over both');
        assert.ok(two.markdown.indexOf(`## ${answersLabel(cla)}`) < two.markdown.indexOf(`## ${label}`));

        const copy = await annotated();
        assert.equal((await run(specExtractAnswersImpl, { files: [file, copy] })).code, 'overlap', 'two fragments of one root writing the same values');
        assert.equal((await run(specExtractAnswersImpl, {})).code, 'invalidInput');
        assert.equal((await run(specExtractAnswersImpl, { file, files: [file] })).code, 'invalidInput');
        assert.equal(answersLabel('x/tom_uam.sbp.tomspecs.yaml'), 'tom_uam.sbp');
        assert.equal(answersLabel('tom_uam.sbp.tomspecs.md'), 'tom_uam.sbp');

        const floor = new Set(READ_ONLY_TOOLS.map((t) => t.name));
        const [extractTool, writeTool] = SPEC_ANSWERS_TOOLS;
        assert.equal(extractTool.name, 'tomAi_specExtractAnswers');
        assert.ok(extractTool.readOnly && floor.has(extractTool.name), 'the extraction is on the floor');
        assert.equal(writeTool.name, 'tomAi_specWriteAnswers');
        assert.ok(!writeTool.readOnly && writeTool.requiresApproval && !floor.has(writeTool.name), 'writing needs approval');
    });

    test('SA-16: writing answers.md', async () => {
        const file = await annotated();
        const output = 'step/02_Deepening/answers.md';
        const dry = await run(specWriteAnswersImpl, { file, output, dryRun: true });
        assert.equal(dry.ok, true, JSON.stringify(dry));
        assert.deepEqual([dry.written, dry.status], [false, 'new']);
        assert.match(dry.diff, /^\+# Answers$/m);
        assert.equal(fs.existsSync(path.join(ws, output)), false, 'a dry run writes nothing');

        const r = JSON.parse(await withTiming('tomAi_specWriteAnswers:typical', () => specWriteAnswersImpl(deps, { file, output })));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual([r.written, r.status, r.file], [true, 'new', output]);
        const text = read(output);
        assert.equal(text, (await run(specExtractAnswersImpl, { file })).markdown, 'the text the extraction answers');

        const same = await run(specWriteAnswersImpl, { file, output });
        assert.deepEqual([same.written, same.status], [false, 'unchanged']);

        await run(specSetAnswerImpl, { file, questionId: 'BQ-01', answer: '(a)' });
        const refused = await run(specWriteAnswersImpl, { file, output });
        assert.equal(refused.code, 'exists');
        assert.equal(read(output), text, 'refused: unchanged');
        const replaced = await run(specWriteAnswersImpl, { file, output, overwrite: true });
        assert.deepEqual([replaced.written, replaced.status], [true, 'changed']);
        assert.match(read(output), /\*\*Answer:\*\* \(a\)/);

        assert.equal((await run(specWriteAnswersImpl, { file, output: '../outside.md' })).ok, false, 'outside the workspace');
        assert.equal((await run(specWriteAnswersImpl, { file })).code, 'invalidInput');
    });

    test('SA-17: the counts across a folder', async () => {
        const dir = `round${++counter}`;
        const put = (name: string, text: string): string => {
            fs.mkdirSync(path.join(ws, dir), { recursive: true });
            fs.writeFileSync(path.join(ws, dir, name), text);
            return `${dir}/${name}`;
        };
        const a = put('a.tomspecs.yaml', meridianScope());
        assert.equal((await run(specSetContentImpl, { file: a, path: VALUE, text: ANNOTATED })).ok, true);
        await run(specSetAnswerImpl, { file: a, questionId: 'BQ-01', answer: '(b)' });
        const b = `${dir}/b.tomspecs.md`;
        assert.equal((await run(specCreateDocumentImpl, { file: b, root: 'SBP' })).ok, true);
        assert.equal((await run(specSetContentImpl, { file: b, path: VALUE, text: ANNOTATED })).ok, true);
        put('c.tomspecs.yaml', meridianScope());
        put('notes.md', '# Notes\n\nNot a spec.\n');

        const r = JSON.parse(await withTiming('tomAi_specAnnotations:dir', () => specAnnotationsImpl(deps, { dir } as never)));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.searched, dir);
        assert.deepEqual(r.documents.map((d: Json) => d.file), [`${dir}/a.tomspecs.yaml`, `${dir}/b.tomspecs.md`, `${dir}/c.tomspecs.yaml`]);
        const [da, db, dc] = r.documents;
        assert.deepEqual(da.counts, { questions: 1, openQuestions: 0, answeredQuestions: 1, comments: 2, marks: 2, unresolvedQuestions: 0, conflicts: 0, openConflicts: 0 });
        assert.deepEqual(db.counts, { questions: 1, openQuestions: 1, answeredQuestions: 0, comments: 2, marks: 2, unresolvedQuestions: 0, conflicts: 0, openConflicts: 0 });
        assert.deepEqual(dc.counts, { questions: 0, openQuestions: 0, answeredQuestions: 0, comments: 0, marks: 0, unresolvedQuestions: 0, conflicts: 0, openConflicts: 0 });
        assert.deepEqual([da.root, db.root, da.findings], ['SBP', 'SBP', 0]);
        assert.deepEqual(r.totals, { documents: 3, withAnnotations: 2, questions: 2, openQuestions: 1, answeredQuestions: 1, comments: 4, marks: 4, findings: 0, unresolvedQuestions: 0, conflicts: 0, openConflicts: 0 });
        assert.equal(r.comments, undefined, 'no lists in the folder form');
        assert.equal(r.truncated, undefined);

        const capped = await run(specAnnotationsImpl, { dir, maxResults: 1 });
        assert.deepEqual([capped.documents.length, capped.truncated, capped.stoppedBy], [1, true, 'maxResults']);
        const late = await run(specAnnotationsImpl, { dir, timeBudgetMs: 1 });
        assert.equal(late.ok, true);
        assert.equal(late.truncated, true, 'the budget is passed on');

        assert.equal((await run(specAnnotationsImpl, { file: a, dir })).code, 'invalidInput');
        assert.equal((await run(specAnnotationsImpl, {})).code, 'invalidInput');
    });

    test('SA-18: a text anchor instead of a paragraph number', async () => {
        // The value's paragraphs: 0 'The order system…', 1 comment C-3, 2 'Orders are {++ always ++} kept…',
        // 3 question BQ-01, 4 'Invoices go to finance.', 5 Ann's comment.
        const file = await annotated();
        const commentAfter = async (anchor: object, text: string): Promise<Json> =>
            run(specInsertCommentImpl, { file, path: VALUE, text, ...anchor });
        const contextOf = async (text: string): Promise<string> =>
            (await list(file)).comments.find((c: Json) => c.text === text)?.context;

        assert.equal((await commentAfter({ afterTextStart: 'Invoices go' }, 'By start.')).ok, true);
        assert.equal(await contextOf('By start.'), 'Invoices go to finance.');
        assert.equal((await commentAfter({ afterTextContains: 'kept' }, 'By contains.')).ok, true);
        assert.match(await contextOf('By contains.'), /^Orders are/);

        const notStart = await commentAfter({ afterTextStart: 'kept' }, 'x');
        assert.equal(notStart.code, 'anchorNotFound', 'a start anchor does not match mid-paragraph');
        assert.equal((await commentAfter({ afterTextStart: 'invoices go' }, 'x')).code, 'anchorNotFound', 'case-sensitive');
        assert.equal((await commentAfter({ afterTextContains: 'What about returns?' }, 'x')).code, 'anchorNotFound',
            'an annotation block is not a paragraph to anchor to');
        const ambiguous = await commentAfter({ afterTextContains: 'o' }, 'x');
        assert.equal(ambiguous.code, 'anchorAmbiguous');
        // The two comments inserted above shifted 'Invoices…' from 4 to 5.
        assert.deepEqual(ambiguous.candidates.map((c: Json) => c.index), [0, 2, 5]);
        assert.match(ambiguous.candidates[0].text, /^The order system/);
        assert.equal((await commentAfter({ afterTextStart: 'Invoices', afterParagraph: 4 }, 'x')).code, 'invalidInput', 'one anchor only');
        assert.equal((await commentAfter({}, 'x')).code, 'invalidInput', 'an anchor is needed');

        const q = await run(specInsertQuestionImpl, {
            file, path: VALUE, afterTextStart: 'The order system',
            question: { id: 'BQ-02', topic: 'scope', text: 'Which spreadsheets?' },
        });
        assert.equal(q.ok, true, JSON.stringify(q));
        const value = (await list(file)).questions.find((x: Json) => x.id === 'BQ-02');
        assert.equal(value.line, 2, 'right after the first paragraph');

        const batch = await run(specApplyEditsImpl, {
            file, edits: [{ op: 'insertComment', path: VALUE, afterTextContains: 'finance', text: 'In a batch.' }],
        });
        assert.equal(batch.ok, true, JSON.stringify(batch));
        assert.equal(await contextOf('In a batch.'), 'Invoices go to finance.');
    });

    // Mark ids are the runtime's `M-<n>`, not camelCase keys.
    /* eslint-disable @typescript-eslint/naming-convention */
    test('SA-19: comments on changes', async () => {
        const file = await annotated();
        const since = new Date();
        const r = JSON.parse(await withTiming('tomAi_specCommentChange:typical', () =>
            specCommentChangeImpl(deps, { file, markId: 'M-2', text: 'why longer?' })));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.markId, 'M-2');
        assert.match(String(r.commentId), /^M-\d+$/);
        assert.match(withoutChangeTimes(read(file), since), /Orders are \{\+\+ always \+\+\} kept \{~~ two ~> three ~~\}\{>> \[~~ two ~> three ~~\] why longer\? <<\}\{@<time>\} years\./);
        const marks = (await list(file, { kinds: ['mark'] })).marks as Json[];
        const change = marks.find((m) => m.markup === '{~~ two ~> three ~~}');
        const comment = marks.find((m) => m.id === r.commentId);
        assert.equal(change.commentId, r.commentId);
        assert.equal(comment.changeId, change.id);
        assert.deepEqual(comment.quotedChange, { kind: 'substitution', oldText: 'two', newText: 'three', outcome: null });

        assert.equal((await run(specCommentChangeImpl, { file, markId: change.id, text: 'again?' })).code, 'annotationRefused', 'one comment per change');
        assert.equal((await run(specCommentChangeImpl, { file, markId: r.commentId, text: 'x' })).code, 'annotationRefused', 'not a change');
        assert.equal((await run(specCommentChangeImpl, { file, markId: 'M-1', text: '' })).ok, false, 'an empty text');

        const edited = JSON.parse(await withTiming('tomAi_specEditMarkComment:typical', () =>
            specEditMarkCommentImpl(deps, { file, markId: r.commentId, text: 'is three enough?' })));
        assert.equal(edited.ok, true, JSON.stringify(edited));
        assert.match(withoutChangeTimes(read(file), since), /\{>> \[~~ two ~> three ~~\] is three enough\? <<\}\{@<time>\} years/, 'the quote stays');
        assert.equal((await run(specEditMarkCommentImpl, { file, markId: 'M-1', text: 'x' })).code, 'annotationRefused', 'a change holds no comment');

        const decided = await run(specDecideMarksImpl, { file, decisions: { [change.id]: 'accept' } });
        assert.equal(decided.ok, true, JSON.stringify(decided));
        assert.match(withoutChangeTimes(read(file), since), /kept three\{>> \[~~ two ~> three ~~ \| accepted\] is three enough\? <<\}\{@<time>\} years\./, 'the outcome recorded, the comment\'s time kept');

        // The same through tomAi_specApplyEdits.
        const batchFile = await annotated();
        const batch = await run(specApplyEditsImpl, { file: batchFile, edits: [
            { op: 'commentChange', markId: 'M-1', text: 'why always?' },
            { op: 'editMarkComment', markId: 'M-2', text: 'always, really?' },
        ] });
        assert.equal(batch.ok, true, JSON.stringify(batch));
        assert.match(read(batchFile), /\{\+\+ always \+\+\}\{>> \[\+\+ always \+\+\] always, really\? <<\}/);
    });
    /* eslint-enable @typescript-eslint/naming-convention */

    test('SA-20: an agent signs its comments', async () => {
        const signed: SpecToolDeps = { ...deps, agentAuthor: () => 'agent_spec_author' };
        const file = await annotated();
        const since = new Date();
        const timed = (f: string): string => withoutChangeTimes(read(f), since);
        const own = JSON.parse(await specInsertCommentImpl(signed, { file, path: VALUE, afterParagraph: 0, text: 'Agent remark.' }));
        assert.equal(own.ok, true, JSON.stringify(own));
        assert.match(timed(file), /> ⬆️ \*\*C-\d+\*\* \(agent_spec_author, <time>\): Agent remark\./);
        const given = JSON.parse(await specInsertCommentImpl(signed, { file, path: VALUE, afterParagraph: 0, text: 'For the user.', author: 'Alexis' }));
        assert.equal(given.ok, true);
        assert.match(timed(file), /\(Alexis, <time>\): For the user\./, 'a given author is kept');
        const change = JSON.parse(await specCommentChangeImpl(signed, { file, markId: 'M-2', text: 'why longer?' }));
        assert.equal(change.ok, true, JSON.stringify(change));
        assert.match(timed(file), /\{>> \[~~ two ~> three ~~\] why longer\? <<\}\{@agent_spec_author <time>\}/);
        const edited = JSON.parse(await specEditMarkCommentImpl(deps, { file, markId: change.commentId, text: 'why three?' }));
        assert.equal(edited.ok, true, JSON.stringify(edited));
        assert.match(timed(file), /\] why three\? <<\}\{@agent_spec_author <time>\}/, 'an edit keeps the author');
        const batchFile = await annotated();
        const batch = JSON.parse(await specApplyEditsImpl(signed, {
            file: batchFile,
            edits: [{ op: 'insertComment', path: VALUE, afterParagraph: 0, text: 'In a batch.' }, { op: 'commentChange', markId: 'M-1', text: 'always?' }],
        }));
        assert.equal(batch.ok, true, JSON.stringify(batch));
        assert.match(timed(batchFile), /\(agent_spec_author, <time>\): In a batch\./);
        assert.match(timed(batchFile), /\] always\? <<\}\{@agent_spec_author <time>\}/);
    });

    test('SA-21: the user\'s review member id is the default author of answers and marked changes', async () => {
        const mine: SpecToolDeps = { ...deps, memberAuthor: () => 'alexis' };
        const file = await annotated();
        const since = new Date();
        const timed = (f: string): string => withoutChangeTimes(read(f), since);
        const r = JSON.parse(await specSetAnswerImpl(mine, { file, questionId: 'BQ-01', answer: '(b) for audit reasons' }));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.author, 'alexis');
        assert.match(timed(file), /\*\*Answer \(alexis[^)]*\):\*\* \(b\) for audit reasons/, 'the member\'s individual answer');
        const other = JSON.parse(await specSetAnswerImpl(mine, { file, questionId: 'BQ-01', answer: '(a)', author: 'bob' }));
        assert.equal(other.author, 'bob', 'a given author is kept');
        assert.match(timed(file), /\*\*Answer \(bob[^)]*\):\*\* \(a\)/);
        const team = JSON.parse(await specSetAnswerImpl(mine, { file, questionId: 'BQ-01', answer: '(b) settled', author: '' }));
        assert.equal(team.author, undefined, '"" writes the team answer');
        assert.match(timed(file), /\*\*Answer( \(<time>\))?:\*\* \(b\) settled/);
        assert.equal(JSON.parse(await specSetAnswerImpl(deps, { file: await annotated(), questionId: 'BQ-01', answer: '(b)' })).author, undefined, 'no member id: the team answer, as before');
        // A marked change is the agent's: signed agent_<role> also when a member id is set.
        const agentAndMember: SpecToolDeps = { ...mine, agentAuthor: () => 'agent_spec_author' };
        const marked = `m${++counter}.tomspecs.yaml`;
        fs.writeFileSync(path.join(ws, marked), meridianScope());
        assert.equal((await run(specSetContentImpl, { file: marked, path: VALUE, text: 'Orders are kept two years.' })).ok, true);
        const m = JSON.parse(await specSetContentImpl(agentAndMember, { file: marked, path: VALUE, text: 'Orders are kept three years.', marked: true }));
        assert.equal(m.ok, true, JSON.stringify(m));
        assert.match(m.value, /\{~~\s*two\s*~>\s*three\s*~~\}\{@agent_spec_author[^}]*\}/);
        assert.doesNotMatch(m.value, /\{@alexis/, 'not the user\'s member id');
        const given = JSON.parse(await specSetContentImpl(agentAndMember, { file: marked, path: VALUE, text: 'Orders are kept four years.', marked: true, author: 'alexis' }));
        assert.match(given.value, /\{@alexis[^}]*\}/, 'a given author: what the user said, in their name');
        const anon = JSON.parse(await specSetContentImpl(agentAndMember, { file: marked, path: VALUE, text: 'Orders are kept five years.', marked: true, author: '' }));
        assert.doesNotMatch(anon.value, /\{@(alexis|agent_spec_author)/, '"" attributes the change to nobody');
    });

    test('SA-22: a given change time', async () => {
        const T1 = '2026-11-01T08:30+01:00';
        const T2 = '2026-11-02T09:45Z';
        const file = await annotated();
        const ok = async (impl: (d: SpecToolDeps, i: Json) => Promise<string>, input: object): Promise<Json> => {
            const r = await run(impl, { file, ...input });
            assert.equal(r.ok, true, JSON.stringify(r));
            return r;
        };
        const c = await ok(specInsertCommentImpl, { path: VALUE, afterParagraph: 0, text: 'Timed remark.', author: 'Ann', at: T1 });
        assert.ok(read(file).includes(`(Ann, ${T1}): Timed remark.`));
        await ok(specEditCommentImpl, { commentId: c.id, text: 'Edited remark.', at: T2 });
        assert.ok(read(file).includes(`(Ann, ${T2}): Edited remark.`), 'the edit\'s time replaces the old');
        await ok(specInsertQuestionImpl, { afterComment: 'C-3', question: { id: 'BQ-02', topic: 'returns', text: 'Returns?' }, at: T1 });
        assert.ok(read(file).includes(`**❓ BQ-02 (${T1}) — returns:**`));
        await ok(specSetAnswerImpl, { questionId: 'BQ-02', answer: '(a)', at: T2 });
        assert.ok(read(file).includes(`**Answer (${T2}):** (a)`));
        const q = (await list(file)).questions.find((x: Json) => x.id === 'BQ-02');
        assert.deepEqual([q.changedAt, q.answerChangedAt], [T1, T2], 'the header time and the answer time');
        assert.equal((await list(file)).questions.find((x: Json) => x.id === 'BQ-01').changedAt, null, 'an untimed header');
        const cc = await ok(specCommentChangeImpl, { markId: 'M-2', text: 'why?', author: 'bob', at: T1 });
        assert.ok(read(file).includes(`why? <<}{@bob ${T1}}`));
        await ok(specEditMarkCommentImpl, { markId: cc.commentId, text: 'why three?', at: T2 });
        assert.ok(read(file).includes(`why three? <<}{@bob ${T2}}`));

        const before = read(file);
        const bad = await run(specSetAnswerImpl, { file, questionId: 'BQ-02', answer: '(b)', at: 'yesterday' });
        assert.equal(bad.ok, false, 'a malformed time is refused');
        assert.equal(read(file), before, 'nothing written');

        const batchFile = await annotated();
        const batch = await run(specApplyEditsImpl, { file: batchFile, edits: [
            { op: 'insertComment', path: VALUE, afterParagraph: 0, text: 'In a batch.', at: T1 },
            { op: 'setAnswer', questionId: 'BQ-01', answer: '(b)', at: T2 },
        ] });
        assert.equal(batch.ok, true, JSON.stringify(batch));
        assert.ok(read(batchFile).includes(`(${T1}): In a batch.`));
        assert.ok(read(batchFile).includes(`**Answer (${T2}):** (b)`));

        const marked = `m${++counter}.tomspecs.yaml`;
        fs.writeFileSync(path.join(ws, marked), meridianScope());
        assert.equal((await run(specSetContentImpl, { file: marked, path: VALUE, text: 'Kept two years.' })).ok, true);
        const m = await run(specSetContentImpl, { file: marked, path: VALUE, text: 'Kept three years.', marked: true, author: 'carol', at: T1 });
        assert.equal(m.ok, true, JSON.stringify(m));
        assert.match(m.value, new RegExp(`\\{@carol ${T1.replace('+', '\\+')}\\}`));
    });

    test('SA-25: a marked write is marked throughout or refused; the agent signs it', async () => {
        const agent: SpecToolDeps = { ...deps, memberAuthor: () => 'alexis', agentAuthor: () => 'agent_spec_author' };
        const FR1 = 'SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1';
        const file = `m${++counter}.tomspecs.yaml`;
        fs.writeFileSync(path.join(ws, file), meridianScope());
        const code = (v: string): string => ['Before the code.', '', '```text', `limit = ${v}`, '```', '', 'After the code.'].join('\n');
        assert.equal((await run(specSetContentImpl, { file, path: VALUE, text: code('10') })).ok, true);
        const before = read(file);
        const inCode = JSON.parse(await specSetContentImpl(agent, { file, path: VALUE, text: code('20'), marked: true }));
        assert.equal(inCode.code, 'markInexact', JSON.stringify(inCode));
        assert.match(inCode.error, /Nothing was written/);
        assert.equal(read(file), before, 'refused: nothing written');
        // In a batch the whole batch is refused, the entry before it included.
        const batch = JSON.parse(await specApplyEditsImpl(agent, { file, edits: [
            { op: 'setFormField', path: `${FR1}/FRED`, field: 'description', value: 'The system must archive orders.', marked: true },
            { op: 'setContent', path: VALUE, text: code('30'), marked: true },
        ] }));
        assert.equal(batch.code, 'markInexact', JSON.stringify(batch));
        assert.equal(read(file), before);
        // The batch signs as the single tools do: agent_<role>, not the member id.
        const signed = JSON.parse(await specApplyEditsImpl(agent, { file, edits: [
            { op: 'setFormField', path: `${FR1}/FRED`, field: 'description', value: 'The system must archive orders.', marked: true },
        ] }));
        assert.equal(signed.ok, true, JSON.stringify(signed));
        assert.match(read(file), /\{@agent_spec_author [^}]*\}/);
        assert.doesNotMatch(read(file), /\{@alexis/);
        const field = JSON.parse(await specSetFormFieldImpl(agent, { file, path: `${FR1}/FRED`, field: 'description', value: 'The system must delete orders.', marked: true }));
        assert.match(field.value, /\{@agent_spec_author [^}]*\}/);
    });

    test('SA-26: marks stay outside the reading notation', async () => {
        const agent: SpecToolDeps = { ...deps, agentAuthor: () => 'agent_spec_author' };
        const file = `m${++counter}.tomspecs.yaml`;
        fs.writeFileSync(path.join(ws, file), meridianScope());
        const old = ['Error handling:', '', '- Rows are kept (-> FR-64) for audits.', '- Other rows go.'].join('\n');
        const neu = old.replace('FR-64', 'FR-65');
        assert.equal((await run(specSetContentImpl, { file, path: VALUE, text: old })).ok, true);
        const r = JSON.parse(await specSetContentImpl(agent, { file, path: VALUE, text: neu, marked: true }));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.match(r.value, /^- \{~~ Rows are kept \(-> FR-64\) for audits\. ~> Rows are kept \(-> FR-65\) for audits\. ~~\}\{@agent_spec_author [^}]*\}$/m,
            'the changed line one substitution, the list marker outside');
        assert.ok(!r.validation.introduced.some((e: Json) => e.code === 'markAcrossNotation'), JSON.stringify(r.validation.introduced));
        assert.equal(notationCrossings(r.value), 0);
        assert.equal(applyInlineMarksText(r.value, { accept: true }), neu);
        assert.equal(applyInlineMarksText(r.value, { accept: false }), old);
        // A change outside a citation keeps its word marks.
        const words = JSON.parse(await specSetContentImpl(agent, { file: (fs.writeFileSync(path.join(ws, `w${counter}.tomspecs.yaml`), meridianScope()), `w${counter}.tomspecs.yaml`), path: VALUE, text: 'Orders are kept three years.', marked: true }));
        assert.equal(words.ok, true);
    });

    test('SA-27: a narrative section\'s own text takes questions and comments', async () => {
        const file = `drm${++counter}.tomspecs.yaml`;
        const NARRATIVE = 'DRM/featurePrioritization/featureStageMatrix/matrixNarrative';
        fs.writeFileSync(path.join(ws, file), [
            'version: 2', 'document:', '  DRM D11DeliveryRoadmap:', '    FEPR featurePrioritization:', '      FESTMA featureStageMatrix:',
            '        matrixNarrative:', '          content: |2-', '            **Feature–stage matrix.** The stage of each feature stands in its entry.', '',
            '            29 features are mapped to the stages.', '',
        ].join('\n'));
        const view = await run(specGetSectionImpl, { file, path: NARRATIVE });
        assert.equal(view.ok, true, JSON.stringify(view));
        assert.match(view.section.value, /^\*\*Feature–stage matrix\.\*\*/, 'the section\'s own text, shown as its value');
        const q = await run(specInsertQuestionImpl, { file, path: NARRATIVE, afterTextStart: '29 features', question: { id: 'DQ-901', topic: 'matrix', text: 'Keep the table?', options: ['yes', 'no'] } });
        assert.equal(q.ok, true, JSON.stringify(q));
        assert.match(read(file), /> \*\*❓ DQ-901[^\n]*— matrix:\*\* Keep the table\?/);
        const c = await run(specInsertCommentImpl, { file, path: NARRATIVE, afterParagraph: 0, text: 'Is the entry the place?' });
        assert.equal(c.ok, true, JSON.stringify(c));
        const notes = await run(specAnnotationsImpl, { file, path: NARRATIVE });
        assert.deepEqual([notes.questions.length, notes.comments.length], [1, 1]);
        // A form is still named with `field`; a section without text of its own is refused as before.
        const wrong = await run(specInsertQuestionImpl, { file, path: 'DRM/featurePrioritization/featureStageMatrix', afterParagraph: 0, question: { id: 'DQ-902', topic: 't', text: 'x?' } });
        assert.equal(wrong.code, 'wrongKind');
        assert.match(wrong.error, /a section that holds text of its own/);
    });

    test('SA-28: a one-word value replaced keeps the old value (markedold1)', async () => {
        const agent: SpecToolDeps = { ...deps, agentAuthor: () => 'agent_spec_author' };
        const file = `m${++counter}.tomspecs.yaml`;
        fs.writeFileSync(path.join(ws, file), meridianScope());
        const FR1 = 'SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1';
        for (const [old, neu] of [['Proposed', 'Approved'], ['draft', 'final release']] as const) {
            assert.equal((await run(specSetFormFieldImpl, { file, path: `${FR1}/FRED`, field: 'description', value: old })).ok, true);
            const r = JSON.parse(await specSetFormFieldImpl(agent, { file, path: `${FR1}/FRED`, field: 'description', value: neu, marked: true }));
            assert.equal(r.ok, true, JSON.stringify(r));
            assert.match(r.value, new RegExp(`^\\{~~ ${old} ~> ${neu} ~~\\}\\{@agent_spec_author [^}]*\\}$`), `${old} -> ${neu}: a substitution keeping the old value (${r.value})`);
            assert.equal(applyInlineMarksText(r.value, { accept: false }), old, 'rejected: the old value');
            assert.equal(applyInlineMarksText(r.value, { accept: true }), neu, 'accepted: the new value');
        }
    });

    test('SA-29: a document its YAML reader cannot read is refused, never written (markedold1)', async () => {
        const agent: SpecToolDeps = { ...deps, agentAuthor: () => 'agent_spec_author' };
        const file = `m${++counter}.tomspecs.yaml`;
        fs.writeFileSync(path.join(ws, file), meridianScope());
        const FR1 = 'SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1';
        assert.equal((await run(specSetFormFieldImpl, { file, path: `${FR1}/FRED`, field: 'description', value: 'first line\nsecond line' })).ok, true);
        // A script writes a mark with a line break into the block scalar and leaves the next line unindented.
        const text = read(file);
        const at = text.indexOf('second line');
        assert.ok(at > 0);
        const broken = `${text.slice(0, at)}second line{++;\nDQ-219 (a) — confirmed++}{@agent_spec_author 2027-01-02T01:20+01:00}${text.slice(at + 'second line'.length)}`;
        fs.writeFileSync(path.join(ws, file), broken);
        const r = JSON.parse(await specSetFormFieldImpl(agent, { file, path: `${FR1}/FREP`, field: 'priority', value: 'could', marked: true }));
        assert.equal(r.ok, false, JSON.stringify(r));
        assert.match(String(r.error ?? ''), /line \d+ cannot be read/, JSON.stringify(r));
        assert.equal(read(file), broken, 'nothing written: the rest of the document is not dropped');
    });
});
