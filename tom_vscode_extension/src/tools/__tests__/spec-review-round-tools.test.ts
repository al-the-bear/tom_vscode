/**
 * Team review rounds (ccparity_f_teamreview-2; SOM §11.9.8, §11.9.9; CC-64,
 * CC-65, CC-75, CC-77, C-42, C-43, C-52, C-54): the round folder, the copies'
 * status, the merge through the runtime's mergeReviews, the conflict
 * decisions, the review readers with team notation, and plain Markdown
 * questions — for TomSpecs documents and plain annotated Markdown.
 *
 *   RR-1  tomAi_specReviewRoundCreate, plain Markdown (the review layout, utils/reviewRound.ts): `members`
 *         required (`noTeam`), a bad team refused (`invalidTeam`); review.yaml (documents, members,
 *         coordinator, author, guests, rounds with date, team and sent marks) and round-1/outbound/base/<file>,
 *         no member folder and nothing returned; the same review again is its next round (round-2, the base as
 *         the document is now, round 1 kept); other documents refused (`documentsDiffer`); the default
 *         `<document folder>/reviews/<stem>-<stamp>`, or `storage` and `name`
 *   RR-2  tomAi_specReviewRoundStatus, read from the folder: prepared, sent (review.yaml's mark), a member's own
 *         outbound folder, returned (returned/<member>/) and changed with its counts; a guest's folder listed
 *         unnamed; a copy whose headings do not fit the base is invalid with its problem (CC-65); a path in no
 *         review and a round the review lacks refused (`notARound`)
 *   RR-3  tomAi_specMergeReviews, plain Markdown (the conformance case "plain Markdown is merged by heading
 *         path, a guest included"): the guest question offers the three answers (from now on / the next round
 *         only / no, tdrguest2); an unnamed guest refused (`guestUnnamed`), a dry run writes nothing, the
 *         merge writes consolidated/<file> and merge-report.json (the runtime's report per document), keeps the
 *         guest and the merge in review.yaml; an invalid copy refuses the merge (`structureMismatch`)
 *   RR-3-B review.yaml's `nextRound` (team_document_review PD-11: the guests accepted for the next round only,
 *         written by 03 Hand Back) is kept through a merge; a `nextRound` that is no list is not read
 *   RR-4  conflicts in plain Markdown: two members change one sentence differently → X-1; tomAi_specDecideConflicts
 *         writes the decision (a letter, `base`, text; "" reopens), refuses an unknown conflict or letter
 *   RR-4-B (qrfix10) reading a merged plain Markdown file: tomAi_specAnnotations lists its conflicts (base, the
 *         alternatives with their members, the decision — open, then decided), its questions with the members'
 *         individual answers, its marks with their authors and its comments, each with its file line (1-based), no
 *         `path` (refused when given) and no `marksRevision`; a block in fenced code is not an annotation.
 *         tomAi_mdQuestions gives each question its individual `answers` (members, answer, letter, line; a trailing
 *         change time is not a member), absent when there are none
 *   RR-5  a SOM document with its own team: the round takes the document's team (owner = author), the merged
 *         document has a conflict listed by tomAi_specAnnotations (base, alternatives, members), individual
 *         answers on its question, counts with conflicts; tomAi_specRemoveAllAnnotations refuses while the conflict
 *         is undecided (`conflictUndecided`), applies it once decided; tomAi_specExtractAnswers lists the
 *         individual answers beside the team answer
 *   RR-5-C a SOM document round with a guest copy: the merged document's guest question offers the three answers
 *         ((a) yes, from now on — recommended; (b) yes, the next round only; (c) no)
 *   RR-6  a SOM document without a team takes the blueprint's: its entry for the document type, else its
 *         default team
 *   RR-7  tomAi_mdInsertQuestion: the agent's proposal question in plain Markdown, after a paragraph or at the
 *         end, read back by tomAi_mdQuestions; an id the file has, a missing or ambiguous anchor refused
 *   RR-9  a round folder of the layout before (round.yaml, base, copies at the top, merged/) is converted in
 *         place on first use: the base into outbound/base/, a changed copy into returned/<member>/ (one equal to
 *         the base dropped), merged/ into consolidated/ (its report wrapped), round.yaml into review.yaml (guests,
 *         nextRound, the merge kept); then it reads and merges as any review; a create on one converts it first
 *   RR-10 a review of several documents: returned means every document, each merged with its own report; the
 *         consolidated state follows the open conflicts; the next round takes the review's documents and team;
 *         status reads the last round, a path inside a round that round; two documents of one file name refused
 *   RR-8  registration: the four round tools and tomAi_mdInsertQuestion are registered; status reads (MCP floor),
 *         the others need approval
 */

/* eslint-disable @typescript-eslint/naming-convention -- conflict ids (`X-1`) are the decisions' keys */
import test, { before, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
import { withTiming } from './_timing.js';
installVscodeStub({});

import { SomModelService } from '../../services/som-model-service.js';
import { SomDocumentStore } from '../../services/som-document-store.js';
import type { SpecToolDeps } from '../spec-tool-common.js';
import { specAddNodeImpl, specCreateDocumentImpl, specSetContentImpl } from '../spec-edit-tools.js';
import { specAnnotationsImpl, specRemoveAllAnnotationsImpl, specSetAnswerImpl, specInsertQuestionImpl } from '../spec-annotation-tools.js';
import { specExtractAnswersImpl } from '../spec-answers-tools.js';
import {
    SPEC_REVIEW_ROUND_TOOLS,
    specDecideConflictsImpl,
    specMergeReviewsImpl,
    specReviewRoundCreateImpl,
    specReviewRoundStatusImpl,
} from '../spec-review-round-tools.js';
import { MD_INSERT_QUESTION_TOOL, mdInsertQuestionImpl, mdQuestionsImpl } from '../md-question-tools.js';
import { ALL_SHARED_TOOLS, READ_ONLY_TOOLS } from '../tool-executors.js';
import { parseReview } from '../../utils/reviewRound.js';

const CORPUS = path.resolve(__dirname, '..', '..', '..', '..', '..', 'ai_build', 'tom_som_conformance', 'corpus', 'review_merge_cases.json');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const CASES: Json[] = JSON.parse(fs.readFileSync(CORPUS, 'utf8')).cases;
const MD_CASE = CASES.find((c) => c.name === 'plain Markdown is merged by heading path, a guest included');

const ws = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'review-round-')));
const service = SomModelService.instance;
const deps: SpecToolDeps = { wsRoot: ws, store: new SomDocumentStore(service), service };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = async (impl: (d: any, i: any) => Promise<string>, input: object): Promise<Json> => JSON.parse(await impl(deps, input));
const put = (name: string, text: string): string => {
    fs.mkdirSync(path.dirname(path.join(ws, name)), { recursive: true });
    fs.writeFileSync(path.join(ws, name), text);
    return name;
};
const read = (name: string): string => fs.readFileSync(path.join(ws, name), 'utf8');
const exists = (name: string): boolean => fs.existsSync(path.join(ws, name));
/** A member's returned copy of round 1, started from the base (as a reviewer starts from what was sent): its path. */
const returned = (review: string, memberId: string, file: string, round = 1): string => {
    const to = `${review}/round-${round}/returned/${memberId}/${file}`;
    fs.mkdirSync(path.dirname(path.join(ws, to)), { recursive: true });
    fs.copyFileSync(path.join(ws, `${review}/round-${round}/outbound/base/${file}`), path.join(ws, to));
    return to;
};

const TEAM = MD_CASE.options.team;
const ALICE = MD_CASE.copies.find((c: Json) => c.memberId === 'alice');
const ERIN = MD_CASE.copies.find((c: Json) => c.memberId === 'erin');

describe('Team review rounds', () => {
    before(() => { void service.model; });

    test('RR-1: create a plain Markdown review', async () => {
        put('md1/payment.md', MD_CASE.base);
        const none = await run(specReviewRoundCreateImpl, { file: 'md1/payment.md' });
        assert.equal(none.code, 'noTeam', JSON.stringify(none));
        const bad = await run(specReviewRoundCreateImpl, { file: 'md1/payment.md', members: [{ memberId: 'Alice', displayName: 'A', role: 'r' }] });
        assert.equal(bad.code, 'invalidTeam');
        const twice = await run(specReviewRoundCreateImpl, { file: 'md1/payment.md', members: [TEAM[0], TEAM[0]] });
        assert.equal(twice.code, 'invalidTeam');

        const r = await withTiming('tomAi_specReviewRoundCreate:typical', () => run(specReviewRoundCreateImpl, {
            file: 'md1/payment.md', review: 'md1/review', members: TEAM, date: '2026-11-05', author: 'Alice Owner',
        }));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.kind, 'markdown');
        assert.equal(r.teamSource, 'members');
        assert.equal(r.review, 'md1/review');
        assert.equal(r.round, 1);
        assert.equal(r.base, 'md1/review/round-1/outbound/base/payment.md');
        assert.deepEqual(r.returnTo, { alice: 'md1/review/round-1/returned/alice', bob: 'md1/review/round-1/returned/bob' });
        assert.equal(read('md1/review/round-1/outbound/base/payment.md'), MD_CASE.base);
        assert.equal(exists('md1/review/round-1/outbound/alice'), false, 'no member folder: everyone gets the base');
        assert.equal(exists('md1/review/round-1/returned'), false, 'nothing returned yet');
        const review = parseReview(read('md1/review/review.yaml'));
        assert.equal(review.name, 'review');
        assert.deepEqual(review.documents, [{ document: 'md1/payment.md', file: 'payment.md', kind: 'markdown' }]);
        assert.deepEqual(review.members, TEAM);
        assert.equal(review.coordinator, 'alice');
        assert.equal(review.author, 'Alice Owner');
        assert.deepEqual(review.guests, []);
        assert.deepEqual(review.rounds.map((x) => [x.number, x.date, x.team, x.sent]), [[1, '2026-11-05', TEAM, {}]]);

        // The same review again: its next round, from the document as it is now.
        put('md1/payment.md', `${MD_CASE.base}\nA second pass.\n`);
        const next = await run(specReviewRoundCreateImpl, { review: 'md1/review', date: '2026-11-12' });
        assert.equal(next.ok, true, JSON.stringify(next));
        assert.equal(next.round, 2);
        assert.equal(next.teamSource, 'review.yaml');
        assert.match(read('md1/review/round-2/outbound/base/payment.md'), /A second pass/);
        assert.equal(read('md1/review/round-1/outbound/base/payment.md'), MD_CASE.base, 'round 1 keeps its base');
        assert.deepEqual(parseReview(read('md1/review/review.yaml')).rounds.map((x) => x.number), [1, 2]);
        put('md1/other.md', '# Other\n');
        const differ = await run(specReviewRoundCreateImpl, { file: 'md1/other.md', review: 'md1/review', members: TEAM });
        assert.equal(differ.code, 'documentsDiffer');

        const dflt = await run(specReviewRoundCreateImpl, { file: 'md1/payment.md', members: TEAM });
        assert.equal(dflt.ok, true);
        assert.match(dflt.review, /^md1\/reviews\/payment-\d{8}-\d{4}$/);
        const stored = await run(specReviewRoundCreateImpl, { file: 'md1/payment.md', members: TEAM, storage: 'shared', name: 'payment-team' });
        assert.equal(stored.review, 'shared/reviews/payment-team');
    });

    test('RR-2: round status, read from the folder', async () => {
        put('md2/payment.md', MD_CASE.base);
        await run(specReviewRoundCreateImpl, { file: 'md2/payment.md', review: 'md2/review', members: TEAM, date: '2026-11-05' });
        const first = await run(specReviewRoundStatusImpl, { round: 'md2/review' });
        assert.equal(first.ok, true, JSON.stringify(first));
        assert.deepEqual(first.summary, { members: 2, prepared: 2, sent: 0, returned: 0, invalid: 0, guests: 0, unnamedGuests: 0, consolidated: false });
        assert.equal(first.members[0].outbound, 'md2/review/round-1/outbound/base');

        // Sent: a mark in review.yaml (Webwork, or the user by hand); a member's own outbound folder.
        put('md2/review/review.yaml', read('md2/review/review.yaml').replace('sent: {}', 'sent:\n      alice: "2026-11-05T10:00:00.000Z"'));
        put('md2/review/round-1/outbound/bob/payment.md', `${MD_CASE.base}\nFor Bob only.\n`);
        put('md2/review/round-1/returned/alice/payment.md', ALICE.document);
        put('md2/review/round-1/returned/erin/payment.md', ERIN.document);
        const s = await withTiming('tomAi_specReviewRoundStatus:typical', () => run(specReviewRoundStatusImpl, { round: 'md2/review/round-1' }));
        const alice = s.members.find((m: Json) => m.memberId === 'alice');
        assert.equal(alice.sent, '2026-11-05T10:00:00.000Z');
        assert.equal(alice.returned, true);
        assert.equal(alice.changed, true);
        assert.equal(alice.valid, true);
        assert.equal(alice.displayName, 'Alice Owner');
        assert.deepEqual(alice.documents[0].counts, { comments: 0, questions: 1, conflicts: 0, openConflicts: 0, marks: 0 });
        assert.equal(alice.documents[0].file, 'md2/review/round-1/returned/alice/payment.md');
        const bob0 = s.members.find((m: Json) => m.memberId === 'bob');
        assert.deepEqual([bob0.returned, bob0.sent, bob0.outbound], [false, null, 'md2/review/round-1/outbound/bob']);
        assert.equal(s.guests.length, 1);
        assert.equal(s.guests[0].memberId, 'erin');
        assert.equal(s.guests[0].named, false);
        assert.deepEqual([s.summary.sent, s.summary.returned, s.summary.unnamedGuests], [1, 1, 1]);

        put('md2/review/round-1/returned/bob/payment.md', '# Another title\n\nText.\n');
        const broken = await run(specReviewRoundStatusImpl, { round: 'md2/review' });
        const bob = broken.members.find((m: Json) => m.memberId === 'bob');
        assert.equal(bob.valid, false);
        assert.match(bob.problem, /Headings of the base are missing/);
        assert.equal(broken.summary.invalid, 1);

        const notARound = await run(specReviewRoundStatusImpl, { round: 'md2' });
        assert.equal(notARound.code, 'notARound');
        const noSuch = await run(specReviewRoundStatusImpl, { round: 'md2/review/round-4' });
        assert.equal(noSuch.code, 'notARound');
    });

    test('RR-3: merge plain Markdown', async () => {
        put('md3/payment.md', MD_CASE.base);
        await run(specReviewRoundCreateImpl, { file: 'md3/payment.md', review: 'md3/review', members: TEAM, date: '2026-11-05', author: 'Alice Owner' });
        const nothing = await run(specMergeReviewsImpl, { round: 'md3/review' });
        assert.equal(nothing.code, 'nothingReturned');

        put('md3/review/round-1/returned/alice/payment.md', ALICE.document);
        put('md3/review/round-1/returned/erin/payment.md', ERIN.document);
        const unnamed = await run(specMergeReviewsImpl, { round: 'md3/review' });
        assert.equal(unnamed.code, 'guestUnnamed', JSON.stringify(unnamed));
        assert.deepEqual(unnamed.guests, ['erin']);

        const guests = [{ memberId: 'erin', displayName: 'Erin Ops', role: 'Operations' }];
        const dry = await run(specMergeReviewsImpl, { round: 'md3/review', guests, dryRun: true });
        assert.equal(dry.ok, true, JSON.stringify(dry));
        assert.equal(dry.written, false);
        assert.equal(dry.mergedText, MD_CASE.expect.merged);
        assert.equal(exists('md3/review/round-1/consolidated'), false);

        const r = await withTiming('tomAi_specMergeReviews:typical', () => run(specMergeReviewsImpl, { round: 'md3/review', guests }));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.merged, 'md3/review/round-1/consolidated/payment.md');
        assert.equal(r.reportFile, 'md3/review/round-1/consolidated/merge-report.json');
        assert.deepEqual(r.mergedCopies, ['alice', 'erin']);
        assert.deepEqual(r.notReturned, ['bob']);
        const merged = read('md3/review/round-1/consolidated/payment.md');
        assert.equal(merged, MD_CASE.expect.merged);
        // The guest question offers PD-11's three answers (tom_specs tdrguest2, vscimpb115), not the old two.
        assert.match(merged, /> - \*\*\(a\)\*\* yes, from now on\n> - \(b\) yes, the next round only\n> - \(c\) no\n/);
        assert.doesNotMatch(merged, /yes, from the next round on|no, this round only/);
        assert.deepEqual(r.report, MD_CASE.expect.report);
        assert.deepEqual(JSON.parse(read('md3/review/round-1/consolidated/merge-report.json')),
            { format: 2, documents: [{ file: 'payment.md', document: 'md3/payment.md', report: MD_CASE.expect.report }] });
        assert.equal(r.summary.guestQuestions, 1);
        assert.equal(r.summary.answers, 1);
        const review = parseReview(read('md3/review/review.yaml'));
        assert.deepEqual(review.guests, guests, 'the guest is kept in review.yaml');
        assert.deepEqual(review.rounds[0].merged?.files, ['round-1/consolidated/payment.md']);
        assert.equal(review.rounds[0].merged?.report, 'round-1/consolidated/merge-report.json');
        // Named in review.yaml now: no `guests` needed again.
        const again = await run(specMergeReviewsImpl, { round: 'md3/review', dryRun: true });
        assert.equal(again.ok, true, JSON.stringify(again));

        put('md3/review/round-1/returned/bob/payment.md', '# Other\n\nText.\n');
        const mismatch = await run(specMergeReviewsImpl, { round: 'md3/review', dryRun: true });
        assert.equal(mismatch.code, 'structureMismatch');
        assert.equal(mismatch.copies[0].memberId, 'bob');
    });

    test('RR-3-B: nextRound is kept through a merge', async () => {
        put('md3b/payment.md', MD_CASE.base);
        await run(specReviewRoundCreateImpl, { file: 'md3b/payment.md', review: 'md3b/review', members: TEAM, date: '2026-11-05', author: 'Alice Owner' });
        // 03 Hand Back of a round before: the guests accepted for the next round only.
        const nextRound = [{ memberId: 'frank', displayName: 'Frank Field', role: 'Field service' }];
        put('md3b/review/review.yaml', `${read('md3b/review/review.yaml')}nextRound:\n  - memberId: frank\n    displayName: Frank Field\n    role: Field service\n`);
        assert.deepEqual(parseReview(read('md3b/review/review.yaml')).nextRound, nextRound);
        put('md3b/review/round-1/returned/alice/payment.md', ALICE.document);
        const r = await run(specMergeReviewsImpl, { round: 'md3b/review' });
        assert.equal(r.ok, true, JSON.stringify(r));
        const review = parseReview(read('md3b/review/review.yaml'));
        assert.deepEqual(review.rounds[0].merged?.files, ['round-1/consolidated/payment.md'], 'review.yaml was rewritten by the merge');
        assert.deepEqual(review.nextRound, nextRound, 'nextRound is kept');
        assert.match(read('md3b/review/review.yaml'), /nextRound:\n {2}- memberId: frank/);
        // A review without it stays without it; one that is not a list is not read.
        assert.equal('nextRound' in parseReview(read('md3/review/review.yaml')), false);
        assert.equal('nextRound' in parseReview(read('md3b/review/review.yaml').replace(/nextRound:[\s\S]*?(?=\n\S|$)/, 'nextRound: frank')), false);
    });

    test('RR-4: conflicts in plain Markdown and their decisions', async () => {
        const base = '# Limits\n\nThe limit is 100 EUR.\n';
        put('md4/limits.md', base);
        await run(specReviewRoundCreateImpl, { file: 'md4/limits.md', review: 'md4/review', members: TEAM, date: '2026-11-05', author: 'Alice Owner' });
        put('md4/review/round-1/returned/alice/limits.md', '# Limits\n\nThe limit is 200 EUR.\n');
        put('md4/review/round-1/returned/bob/limits.md', '# Limits\n\nThe limit is 300 EUR.\n');
        const m = await run(specMergeReviewsImpl, { round: 'md4/review' });
        assert.equal(m.ok, true, JSON.stringify(m));
        assert.equal(m.summary.conflicts, 1);
        assert.equal(m.report.conflicts[0].id, 'X-1');
        assert.deepEqual(m.report.conflicts[0].members, ['alice', 'bob']);
        const merged = 'md4/review/round-1/consolidated/limits.md';
        assert.match(read(merged), /> ⚖️ \*\*X-1 — /);
        assert.match(read(merged), /> \*\*Decision:\*\*$/m);

        const unknown = await run(specDecideConflictsImpl, { file: merged, decisions: { 'X-9': 'a' } });
        assert.equal(unknown.code, 'unknownConflict');
        const letter = await run(specDecideConflictsImpl, { file: merged, decisions: { 'X-1': 'z' } });
        assert.equal(letter.code, 'unknownAlternative');
        const bad = await run(specDecideConflictsImpl, { file: merged, decisions: { C1: 'a' } });
        assert.equal(bad.code, 'invalidInput');

        const dry = await run(specDecideConflictsImpl, { file: merged, decisions: { 'X-1': 'b' }, dryRun: true });
        assert.equal(dry.written, false);
        assert.match(dry.diff, /\+> \*\*Decision:\*\* \(b\)/);
        const d = await withTiming('tomAi_specDecideConflicts:typical', () => run(specDecideConflictsImpl, { file: merged, decisions: { 'X-1': 'b' } }));
        assert.equal(d.ok, true, JSON.stringify(d));
        assert.deepEqual(d.decided, [{ id: 'X-1', decision: 'b' }]);
        assert.deepEqual(d.openConflicts, []);
        assert.match(read(merged), /^> \*\*Decision:\*\* \(b\)$/m);
        await run(specDecideConflictsImpl, { file: merged, decisions: { 'X-1': 'base' } });
        assert.match(read(merged), /^> \*\*Decision:\*\* \(base\)$/m);
        const text = await run(specDecideConflictsImpl, { file: merged, decisions: { 'X-1': 'The limit is 250 EUR.' } });
        assert.equal(text.ok, true);
        assert.match(read(merged), /^> \*\*Decision:\*\* The limit is 250 EUR\.$/m);
        const reopened = await run(specDecideConflictsImpl, { file: merged, decisions: { 'X-1': '' } });
        assert.deepEqual(reopened.openConflicts, ['X-1']);
        assert.match(read(merged), /^> \*\*Decision:\*\*$/m);
    });

    test('RR-4-B: reading a merged plain Markdown file', async () => {
        // A merged conflict (as RR-4 merges it), read before and after its decision.
        put('md4b/limits.md', '# Limits\n\nThe limit is 100 EUR.\n');
        await run(specReviewRoundCreateImpl, { file: 'md4b/limits.md', review: 'md4b/review', members: TEAM, date: '2026-11-05', author: 'Alice Owner' });
        put('md4b/review/round-1/returned/alice/limits.md', '# Limits\n\nThe limit is 200 EUR.\n');
        put('md4b/review/round-1/returned/bob/limits.md', '# Limits\n\nThe limit is 300 EUR.\n');
        assert.equal((await run(specMergeReviewsImpl, { round: 'md4b/review' })).ok, true);
        const merged = 'md4b/review/round-1/consolidated/limits.md';
        const headLine = read(merged).split('\n').findIndex((l) => l.startsWith('> ⚖️ **X-1')) + 1;
        const open = await withTiming('tomAi_specAnnotations:plainMarkdown', () => run(specAnnotationsImpl, { file: merged }));
        assert.equal(open.ok, true, JSON.stringify(open));
        assert.deepEqual(open.document.plainMarkdown, true);
        assert.equal(open.document.file, merged);
        assert.equal('marksRevision' in open, false, 'tomAi_specDecideMarks does not take a plain Markdown file');
        assert.equal(open.conflicts.length, 1);
        const x1 = open.conflicts[0];
        assert.equal(x1.id, 'X-1');
        assert.equal(x1.base, 'The limit is 100 EUR.');
        assert.deepEqual(x1.alternatives, [
            { letter: 'a', members: ['alice'], text: 'The limit is 200 EUR.' },
            { letter: 'b', members: ['bob'], text: 'The limit is 300 EUR.' },
        ]);
        assert.equal(x1.decision, '');
        assert.equal(x1.open, true);
        assert.equal(x1.line, headLine, 'the file line of its header');
        assert.equal('path' in x1, false);
        assert.equal(open.counts.conflicts, 1);
        assert.equal(open.counts.openConflicts, 1);
        await run(specDecideConflictsImpl, { file: merged, decisions: { 'X-1': 'b' } });
        const decided = await run(specAnnotationsImpl, { file: merged });
        assert.equal(decided.conflicts[0].decision, '(b)');
        assert.equal(decided.conflicts[0].open, false);
        assert.equal(decided.counts.openConflicts, 0);
        assert.deepEqual((await run(specAnnotationsImpl, { file: merged, openOnly: true })).conflicts, []);
        assert.equal((await run(specAnnotationsImpl, { file: merged, path: 'MD/content' })).code, 'invalidInput');

        // The merged guest case (RR-3's result): individual answers, the mark's author, the guest question.
        const payment = put('md4b/payment.md', `${MD_CASE.expect.merged}\n\n\`\`\`\n> ⚖️ **X-9 — In code:** not a conflict\n> - (a) **alice:** x\n>\n> **Decision:**\n\`\`\`\n`);
        const lines = read(payment).split('\n');
        const lineOf = (start: string): number => lines.findIndex((l) => l.startsWith(start)) + 1;
        const a = await run(specAnnotationsImpl, { file: payment });
        assert.equal(a.ok, true, JSON.stringify(a));
        assert.deepEqual(a.conflicts, [], 'a block in fenced code is not an annotation');
        const q1 = a.questions.find((q: Json) => q.id === 'Q-1');
        assert.deepEqual(q1.answers.map((x: Json) => [x.members, x.answer, x.answerLetter]), [[['alice'], '(a)', 'a'], [['erin'], '(b) — Swiss customers', 'b']]);
        assert.equal(q1.answer, '');
        assert.equal(q1.line, lineOf('> **❓ Q-1'));
        assert.deepEqual(a.questions.map((q: Json) => q.id), ['RQ-1', 'Q-1']);
        assert.deepEqual(a.marks.map((m: Json) => [m.authors, m.line]), [[['alice'], lineOf('The limit is {~~')]]);
        assert.equal(a.counts.questions, 2);
        assert.equal(a.counts.marks, 1);

        // tomAi_mdQuestions: the individual answers beside the team answer.
        const md = await run(mdQuestionsImpl, { file: payment });
        const mq1 = md.questions.find((q: Json) => q.id === 'Q-1');
        assert.deepEqual(mq1.answers, [
            { members: ['alice'], answer: '(a)', letter: 'a', line: lineOf('> **Answer (alice):**') },
            { members: ['erin'], answer: '(b) — Swiss customers', letter: 'b', line: lineOf('> **Answer (erin):**') },
        ]);
        assert.equal('answers' in md.questions.find((q: Json) => q.id === 'RQ-1'), false, 'none: no key');
        const timed = put('md4b/timed.md', '# T\n\n> **❓ Q-2 — Size:** Big?\n> - (a) yes\n> - (b) no\n>\n> **Answer (alice, bob, 2026-11-07T14:05+01:00):** (b) small\n> because it fits\n>\n> **Answer:**\n');
        const t2 = (await run(mdQuestionsImpl, { file: timed })).questions[0];
        assert.deepEqual(t2.answers, [{ members: ['alice', 'bob'], answer: '(b) small\nbecause it fits', letter: 'b', line: 7 }]);
    });

    test('RR-5-C: a SOM document round with a guest copy', async () => {
        const file = 'som5c/req.tomspecs.yaml';
        fs.mkdirSync(path.join(ws, 'som5c'), { recursive: true });
        assert.equal((await run(specCreateDocumentImpl, { file, root: 'RSP' })).ok, true);
        assert.equal((await run(specSetContentImpl, { file, path: 'RSP/content', text: 'Orders are kept two years.' })).ok, true);
        assert.equal((await run(specReviewRoundCreateImpl, { file, review: 'som5c/review', members: TEAM, date: '2026-11-05', author: 'Alice Owner' })).ok, true);
        // A guest's copy: not on the team, named at the merge.
        const guestCopy = returned('som5c/review', 'erin', 'req.tomspecs.yaml');
        assert.equal((await run(specSetContentImpl, { file: guestCopy, path: 'RSP/content', text: 'Orders are kept two years, archived after one.' })).ok, true);
        const m = await run(specMergeReviewsImpl, { round: 'som5c/review', guests: [{ memberId: 'erin', displayName: 'Erin Ops', role: 'Operations' }] });
        assert.equal(m.ok, true, JSON.stringify(m));
        assert.equal(m.summary.guestQuestions, 1);
        const notes = await run(specAnnotationsImpl, { file: 'som5c/review/round-1/consolidated/req.tomspecs.yaml', kinds: ['question'] });
        const guestQuestion = notes.questions.find((q: Json) => /Erin Ops/.test(`${q.topic} ${q.text}`));
        assert.ok(guestQuestion, JSON.stringify(notes.questions));
        // PD-11's three answers (tom_specs tdrguest2, vscimpb115), the first recommended.
        assert.deepEqual(guestQuestion.options.map((o: Json) => [o.letter, o.text, o.bold]),
            [['a', 'yes, from now on', true], ['b', 'yes, the next round only', false], ['c', 'no', false]]);
    });

    test('RR-5: a SOM document with its own team', async () => {
        const file = 'som5/req.tomspecs.yaml';
        fs.mkdirSync(path.join(ws, 'som5'), { recursive: true });
        assert.equal((await run(specCreateDocumentImpl, { file, root: 'RSP' })).ok, true);
        for (const [memberId, displayName, role, owner] of [['alice', 'Alice Owner', 'Product owner', true], ['bob', 'Bob Dev', 'Developer', false]] as const) {
            const a = await run(specAddNodeImpl, { file, parentPath: 'RSP/reviewTeam', childSegment: 'RVMEM-MEMB-LST', fields: { content: { memberId, displayName, role, owner } } });
            assert.equal(a.ok, true, JSON.stringify(a));
        }
        const text = 'Orders are kept two years.\n\n> **❓ RQ-9 — retention:** Is two years enough?\n> - (a) yes\n> - **(b)** no\n> **Answer:**';
        assert.equal((await run(specSetContentImpl, { file, path: 'RSP/content', text })).ok, true);

        const c = await run(specReviewRoundCreateImpl, { file, review: 'som5/review', date: '2026-11-05' });
        assert.equal(c.ok, true, JSON.stringify(c));
        assert.equal(c.kind, 'som');
        assert.equal(c.teamSource, 'document');
        assert.deepEqual(c.team.map((m: Json) => m.memberId), ['alice', 'bob']);
        assert.equal(parseReview(read('som5/review/review.yaml')).author, 'Alice Owner', 'the owner authors the revision entry');

        const copyA = returned('som5/review', 'alice', 'req.tomspecs.yaml');
        const copyB = returned('som5/review', 'bob', 'req.tomspecs.yaml');
        assert.equal((await run(specSetContentImpl, { file: copyA, path: 'RSP/content', text: text.replace('two years', 'three years') })).ok, true);
        assert.equal((await run(specSetContentImpl, { file: copyB, path: 'RSP/content', text: text.replace('two years', 'five years') })).ok, true);
        assert.equal((await run(specSetAnswerImpl, { file: copyA, questionId: 'RQ-9', answer: '(b)', author: '' })).ok, true);
        assert.equal((await run(specSetAnswerImpl, { file: copyB, questionId: 'RQ-9', answer: '(a)', author: '' })).ok, true);

        const s = await run(specReviewRoundStatusImpl, { round: 'som5/review' });
        assert.deepEqual(s.members.map((m: Json) => [m.memberId, m.returned, m.valid]), [['alice', true, true], ['bob', true, true]], JSON.stringify(s));
        assert.equal(s.members[0].documents[0].counts.questions, 1);

        const m = await run(specMergeReviewsImpl, { round: 'som5/review' });
        assert.equal(m.ok, true, JSON.stringify(m));
        assert.equal(m.summary.conflicts, 1);
        assert.ok(m.report.revision, 'a SOM merge appends a draft revision entry');
        const merged = 'som5/review/round-1/consolidated/req.tomspecs.yaml';

        const notes = await run(specAnnotationsImpl, { file: merged });
        assert.equal(notes.ok, true, JSON.stringify(notes));
        assert.equal(notes.counts.conflicts, 1);
        assert.equal(notes.counts.openConflicts, 1);
        const [x1] = notes.conflicts;
        assert.equal(x1.id, 'X-1');
        assert.equal(x1.open, true);
        assert.match(x1.base, /two years/);
        assert.deepEqual(x1.alternatives.map((a: Json) => [a.letter, a.members]), [['a', ['alice']], ['b', ['bob']]]);
        const q = notes.questions.find((x: Json) => x.id === 'RQ-9');
        assert.deepEqual(q.answers.map((a: Json) => [a.members, a.answer]), [[['alice'], '(b)'], [['bob'], '(a)']]);
        assert.equal(q.open, true, 'the team has not answered');
        const onlyConflicts = await run(specAnnotationsImpl, { file: merged, kinds: ['conflict'], openOnly: true });
        assert.deepEqual([onlyConflicts.questions.length, onlyConflicts.conflicts.length], [0, 1]);

        const answers = await run(specExtractAnswersImpl, { file: merged, includeOpen: true });
        assert.equal(answers.ok, true, JSON.stringify(answers));
        assert.deepEqual(answers.documents[0].individualAnswers.map((x: Json) => [x.id, x.teamAnswer, x.answers.map((a: Json) => a.members.join(','))]), [['RQ-9', '', ['alice', 'bob']]]);
        assert.match(answers.markdown, /### Individual answers\n\n#### RQ-9 — retention\n\n- \*\*Path:\*\* `RSP\/content`\n- \*\*Team answer:\*\* \(none yet\)\n- \*\*alice:\*\* \(b\)\n- \*\*bob:\*\* \(a\)\n$/);

        const refused = await run(specRemoveAllAnnotationsImpl, { file: merged });
        assert.equal(refused.code, 'conflictUndecided', JSON.stringify(refused));
        assert.match(refused.error, /X-1/);

        const d = await run(specDecideConflictsImpl, { file: merged, decisions: { 'X-1': 'a' } });
        assert.equal(d.ok, true, JSON.stringify(d));
        assert.deepEqual(d.openConflicts, []);
        assert.equal((await run(specReviewRoundStatusImpl, { round: 'som5/review' })).consolidated.consolidated, true, 'merged, every conflict decided');
        const after = await run(specAnnotationsImpl, { file: merged, kinds: ['conflict'] });
        assert.equal(after.conflicts[0].decision, '(a)');
        assert.equal((await run(specSetAnswerImpl, { file: merged, questionId: 'RQ-9', answer: '(b)', author: '' })).ok, true);
        const removed = await run(specRemoveAllAnnotationsImpl, { file: merged });
        assert.equal(removed.ok, true, JSON.stringify(removed));
        assert.equal(removed.removed.conflicts, 1);
        const final = (await run(specAnnotationsImpl, { file: merged })).counts;
        assert.deepEqual([final.conflicts, final.questions, final.marks], [0, 0, 0]);
        assert.match(read(merged), /three years/, 'the decision (a) is applied');
        assert.doesNotMatch(read(merged), /five years/);
    });

    test('RR-6: the blueprint\'s team for a document without one', async () => {
        fs.mkdirSync(path.join(ws, 'som6/docs'), { recursive: true });
        const sbp = 'som6/blueprint.tomspecs.yaml';
        assert.equal((await run(specCreateDocumentImpl, { file: sbp, root: 'SBP' })).ok, true);
        const dflt = await run(specAddNodeImpl, { file: sbp, parentPath: 'SBP/stakeholdersAndGovernance/reviewTeam', childSegment: 'RVMEM-MEMB-LST', fields: { content: { memberId: 'dana', displayName: 'Dana Lead', role: 'Architect', owner: true } } });
        assert.equal(dflt.ok, true, JSON.stringify(dflt));
        const doc = 'som6/docs/req.tomspecs.yaml';
        assert.equal((await run(specCreateDocumentImpl, { file: doc, root: 'RSP' })).ok, true);

        const byDefault = await run(specReviewRoundCreateImpl, { file: doc, review: 'som6/r1' });
        assert.equal(byDefault.ok, true, JSON.stringify(byDefault));
        assert.equal(byDefault.teamSource, 'som6/blueprint.tomspecs.yaml (default team)');
        assert.deepEqual(byDefault.team.map((m: Json) => m.memberId), ['dana']);

        const entry = await run(specAddNodeImpl, { file: sbp, parentPath: 'SBP/stakeholdersAndGovernance', childSegment: 'DCRVTM-DOCR-LST', fields: { content: { documentType: 'd04RequirementsSpecification' } } });
        assert.equal(entry.ok, true, JSON.stringify(entry));
        const member = await run(specAddNodeImpl, { file: sbp, parentPath: entry.path, childSegment: 'RVMEM-MEMB-LST', fields: { content: { memberId: 'erik', displayName: 'Erik Req', role: 'Analyst' } } });
        assert.equal(member.ok, true, JSON.stringify(member));
        const byType = await run(specReviewRoundCreateImpl, { file: doc, review: 'som6/r2', sbp });
        assert.equal(byType.ok, true, JSON.stringify(byType));
        assert.equal(byType.teamSource, 'som6/blueprint.tomspecs.yaml (d04)');
        assert.deepEqual(byType.team.map((m: Json) => m.memberId), ['erik']);
        assert.equal(byType.team.length, 1, 'the most specific team replaces the default');
    });

    test('RR-9: a round folder of the layout before is converted on first use', async () => {
        // round.yaml, base.md, the copies at the top, merged/ with its report — as the tools wrote them before.
        put('md9/payment.md', MD_CASE.base);
        put('md9/review-rounds/payment-1/round.yaml', [
            'format: 1', 'document: md9/payment.md', 'kind: markdown', 'base: base.md', 'extension: .md',
            'created: "2026-11-05T09:00:00.000Z"', 'date: "2026-11-05"', 'author: Alice Owner',
            'team:', ...TEAM.flatMap((m: Json) => [`  - memberId: ${m.memberId}`, `    displayName: ${m.displayName}`, `    role: ${m.role}`]),
            'guests:', '  - memberId: erin', '    displayName: Erin Ops', '    role: Operations',
            'nextRound:', '  - memberId: frank', '    displayName: Frank Field', '    role: Field service',
            'merged:', '  at: "2026-11-06T09:00:00.000Z"', '  file: merged/payment.md', '  report: merged/merge-report.json', '',
        ].join('\n'));
        put('md9/review-rounds/payment-1/base.md', MD_CASE.base);
        put('md9/review-rounds/payment-1/alice.md', ALICE.document);
        put('md9/review-rounds/payment-1/bob.md', MD_CASE.base);
        put('md9/review-rounds/payment-1/erin.md', ERIN.document);
        put('md9/review-rounds/payment-1/merged/payment.md', MD_CASE.expect.merged);
        put('md9/review-rounds/payment-1/merged/merge-report.json', JSON.stringify(MD_CASE.expect.report));

        const s = await run(specReviewRoundStatusImpl, { round: 'md9/review-rounds/payment-1' });
        assert.equal(s.ok, true, JSON.stringify(s));
        const old = 'md9/review-rounds/payment-1';
        assert.deepEqual(s.converted.dropped, ['bob.md'], 'a copy identical to the base was never returned');
        assert.equal(exists(`${old}/round.yaml`), false);
        assert.equal(exists(`${old}/merged`), false);
        assert.equal(read(`${old}/round-1/outbound/base/payment.md`), MD_CASE.base);
        assert.equal(read(`${old}/round-1/returned/alice/payment.md`), ALICE.document);
        assert.equal(read(`${old}/round-1/returned/erin/payment.md`), ERIN.document);
        assert.equal(read(`${old}/round-1/consolidated/payment.md`), MD_CASE.expect.merged);
        assert.deepEqual(JSON.parse(read(`${old}/round-1/consolidated/merge-report.json`)),
            { format: 2, documents: [{ file: 'payment.md', document: 'md9/payment.md', report: MD_CASE.expect.report }] });
        const review = parseReview(read(`${old}/review.yaml`));
        assert.deepEqual(review.documents, [{ document: 'md9/payment.md', file: 'payment.md', kind: 'markdown' }]);
        assert.deepEqual([review.coordinator, review.author, review.members], ['alice', 'Alice Owner', TEAM]);
        assert.deepEqual(review.guests.map((g) => g.memberId), ['erin']);
        assert.deepEqual(review.nextRound?.map((g) => g.memberId), ['frank']);
        assert.deepEqual(review.rounds[0].merged, { at: '2026-11-06T09:00:00.000Z', files: ['round-1/consolidated/payment.md'], report: 'round-1/consolidated/merge-report.json' });
        // The converted round reads as any other: alice and the named guest returned, bob did not.
        assert.deepEqual(s.members.map((m: Json) => [m.memberId, m.returned]), [['alice', true], ['bob', false]]);
        assert.deepEqual(s.guests.map((g: Json) => [g.memberId, g.named]), [['erin', true]]);
        assert.equal(s.consolidated.documents[0].merged, true);
        // A second use converts nothing again, and the merge runs on the new layout.
        const again = await run(specMergeReviewsImpl, { round: old, dryRun: true });
        assert.equal(again.ok, true, JSON.stringify(again));
        assert.equal('converted' in again, false);
        assert.equal(again.mergedText, MD_CASE.expect.merged);
        // A round folder named as the review of a new round converts first, too.
        put('md9/review-rounds/payment-2/round.yaml', [
            'format: 1', 'document: md9/payment.md', 'kind: markdown', 'base: base.md', 'extension: .md', 'date: "2026-11-05"', 'author: Alice Owner',
            'team:', ...TEAM.flatMap((m: Json) => [`  - memberId: ${m.memberId}`, `    displayName: ${m.displayName}`, `    role: ${m.role}`]), '',
        ].join('\n'));
        put('md9/review-rounds/payment-2/base.md', MD_CASE.base);
        const next = await run(specReviewRoundCreateImpl, { review: 'md9/review-rounds/payment-2', date: '2026-11-20' });
        assert.equal(next.ok, true, JSON.stringify(next));
        assert.equal(next.round, 2);
        assert.ok(next.converted, 'converted before its next round');
        assert.equal(exists('md9/review-rounds/payment-2/round-1/outbound/base/payment.md'), true);
        assert.equal(exists('md9/review-rounds/payment-2/round-2/outbound/base/payment.md'), true);
    });

    test('RR-10: a review of several documents, its rounds, consolidated', async () => {
        put('md10/limits.md', '# Limits\n\nThe limit is 100 EUR.\n');
        put('md10/fees.md', '# Fees\n\nThe fee is 2 EUR.\n');
        const c = await run(specReviewRoundCreateImpl, { files: ['md10/limits.md', 'md10/fees.md'], name: 'payments', members: TEAM, date: '2026-11-05' });
        assert.equal(c.ok, true, JSON.stringify(c));
        assert.equal(c.review, 'md10/reviews/payments');
        assert.deepEqual(c.documents.map((d: Json) => d.base), ['md10/reviews/payments/round-1/outbound/base/limits.md', 'md10/reviews/payments/round-1/outbound/base/fees.md']);
        const r = 'md10/reviews/payments';
        put(`${r}/round-1/returned/alice/limits.md`, '# Limits\n\nThe limit is 200 EUR.\n');
        put(`${r}/round-1/returned/bob/limits.md`, '# Limits\n\nThe limit is 300 EUR.\n');
        put(`${r}/round-1/returned/alice/fees.md`, '# Fees\n\nThe fee is {~~ 2 ~> 3 ~~} EUR.\n');
        const half = await run(specReviewRoundStatusImpl, { round: r });
        assert.deepEqual(half.members.map((m: Json) => [m.memberId, m.returned, m.documents.map((d: Json) => d.returned)]),
            [['alice', true, [true, true]], ['bob', false, [true, false]]], 'returned: every document of the set');
        const m = await run(specMergeReviewsImpl, { round: r });
        assert.equal(m.ok, true, JSON.stringify(m));
        assert.deepEqual(m.documents.map((d: Json) => [d.document, d.mergedCopies]), [['md10/limits.md', ['alice', 'bob']], ['md10/fees.md', ['alice']]]);
        assert.equal('report' in m, false, 'several documents: each its own report');
        assert.equal(m.summary.conflicts, 1);
        const report = JSON.parse(read(`${r}/round-1/consolidated/merge-report.json`));
        assert.deepEqual(report.documents.map((d: Json) => d.file), ['limits.md', 'fees.md']);
        const open = await run(specReviewRoundStatusImpl, { round: r });
        assert.deepEqual(open.consolidated.documents.map((d: Json) => [d.merged, d.openConflicts]), [[true, ['X-1']], [true, []]]);
        assert.equal(open.summary.consolidated, false, 'a conflict is open');
        assert.equal((await run(specDecideConflictsImpl, { file: `${r}/round-1/consolidated/limits.md`, decisions: { 'X-1': 'a' } })).ok, true);
        assert.equal((await run(specReviewRoundStatusImpl, { round: r })).summary.consolidated, true);

        // The next round: the review's documents and team; status names the last round, a round folder its own.
        const next = await run(specReviewRoundCreateImpl, { review: r, date: '2026-11-12' });
        assert.equal(next.round, 2);
        assert.deepEqual(next.documents.map((d: Json) => d.document), ['md10/limits.md', 'md10/fees.md']);
        const latest = await run(specReviewRoundStatusImpl, { round: r });
        assert.deepEqual([latest.round, latest.rounds, latest.summary.returned, latest.summary.consolidated], [2, 2, 0, false]);
        const first = await run(specReviewRoundStatusImpl, { round: `${r}/round-1/consolidated` });
        assert.deepEqual([first.round, first.summary.consolidated], [1, true]);
        put('md10/x/limits.md', '# Other limits\n');
        const sameName = await run(specReviewRoundCreateImpl, { files: ['md10/limits.md', 'md10/x/limits.md'], members: TEAM });
        assert.equal(sameName.code, 'invalidInput');
    });

    test('RR-7: tomAi_mdInsertQuestion', async () => {
        const file = put('md7/notes.md', '# Notes\n\nFirst paragraph\ngoes on.\n\nSecond paragraph.\n\n```\nFirst paragraph in code\n```\n');
        const q = { id: 'RQ-1', topic: 'scope', text: 'Is the second part in scope?', options: ['(a) yes', '(b) no'], recommended: 'a', recommendation: 'it is cheap' };
        const r = await withTiming('tomAi_mdInsertQuestion:typical', () => run(mdInsertQuestionImpl, { file, question: q, afterTextContains: 'goes on' }));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.question.id, 'RQ-1');
        assert.equal(r.question.recommended, 'a');
        assert.equal(r.question.open, true);
        const text = read(file);
        assert.match(text, /goes on\.\n\n> \*\*❓ RQ-1 \([^)]+\) — scope:\*\* Is the second part in scope\?\n> - \*\*\(a\)\*\* yes\n> - \(b\) no\n/);
        assert.match(text, /\n> \*\*Answer:\*\*\n\nSecond paragraph\./);
        const all = await run(mdQuestionsImpl, { file });
        assert.deepEqual(all.questions.map((x: Json) => x.id), ['RQ-1']);

        const end = await run(mdInsertQuestionImpl, { file, question: { id: 'RQ-2', topic: 'later', text: 'And then?' } });
        assert.equal(end.ok, true, JSON.stringify(end));
        assert.match(read(file), /```\n\n> \*\*❓ RQ-2 /);

        assert.equal((await run(mdInsertQuestionImpl, { file, question: q })).code, 'ambiguousQuestion', 'an id the file has');
        assert.equal((await run(mdInsertQuestionImpl, { file, question: { ...q, id: 'RQ-3' }, afterTextContains: 'nowhere' })).code, 'unknownQuestion');
        assert.equal((await run(mdInsertQuestionImpl, { file, question: { ...q, id: 'RQ-3' }, afterTextContains: 'paragraph' })).code, 'unknownQuestion', 'on several lines');
        const dry = await run(mdInsertQuestionImpl, { file, question: { ...q, id: 'RQ-3' }, afterLine: 1, dryRun: true });
        assert.equal(dry.written, false);
        assert.doesNotMatch(read(file), /RQ-3/);
    });

    test('RR-8: registration', () => {
        const names = ALL_SHARED_TOOLS.map((t) => t.name);
        for (const t of [...SPEC_REVIEW_ROUND_TOOLS, MD_INSERT_QUESTION_TOOL]) {
            assert.ok(names.includes(t.name), `${t.name} is registered`);
            const reads = t.name === 'tomAi_specReviewRoundStatus';
            assert.equal(t.readOnly, reads, t.name);
            assert.equal(READ_ONLY_TOOLS.some((r) => r.name === t.name), reads, `${t.name} on the read-only floor: ${reads}`);
            if (!reads) { assert.equal(t.requiresApproval, true, t.name); }
        }
        // The SOM question writer is the proposal writer for SOM documents; plain Markdown has its own.
        assert.equal(typeof specInsertQuestionImpl, 'function');
    });
});
