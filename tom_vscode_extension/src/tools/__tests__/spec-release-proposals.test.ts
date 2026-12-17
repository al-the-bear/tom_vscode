/**
 * Accepted proposals, the MD Browser's edits and the holder edit in a release in work (release_cycles 05a_rcy3b;
 * services/review-marks.ts, spec-annotation-tools.ts, spec-release-marks.ts, the holder edit in spec-sync-tools.ts).
 *
 *   RELPROP-1 tomAi_specDecideMarks: an accepted reviewer's proposal becomes a release change mark naming the change
 *             items (the section's heading change ids too), the other proposals stay; a rejection is plain and needs
 *             no change item; an acceptance without one is refused (`noActiveChangeItem`); `all: accept` likewise;
 *             outside a release the acceptance stays plain
 *   RELPROP-2 tomAi_specRemoveAllAnnotations: the proposals accepted as release change marks, the comment blocks
 *             removed, the release change marks kept; tomAi_specApplyEdits marks a batch's accepted proposal
 *   RELPROP-3 the MD Browser's text writes: a block edit of the text becomes release change marks (an answer or a
 *             comment written stays plain; a text edit that also adds a comment block is refused, `mixedEdit`); one
 *             mark accepted, all accepted and one member's accepted become release change marks; a rejection is
 *             plain; the writer factory is null outside a release, refuses a released one, and asks for change items
 *             only when a write needs them
 *   RELPROP-5 (mdbrelanswer1) the MD Browser posts an answer's lines only, not its question block: an answer, an
 *             option pick and a proposed answer in a release in work are decided on the question block around the
 *             edited lines in the file, and written plainly; a text edit next to the block is still marked
 *   RELPROP-4 the holder edit: in a release in work the import and the derive run with `--prm` and `--change-items`
 *             (the derive without `--unmarked`); outside one as before
 */

/* eslint-disable @typescript-eslint/naming-convention -- keys are mark ids and section ids */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub({});

import { prmText } from './_releaseFixture.js';
import { SomModelService } from '../../services/som-model-service.js';
import { SomDocumentStore, nodeSomDocumentIo } from '../../services/som-document-store.js';
import type { SpecToolDeps } from '../spec-tool-common.js';
import { specApplyEditsImpl, specSetContentImpl } from '../spec-edit-tools.js';
import { specDecideMarksImpl, specInsertCommentImpl, specRemoveAllAnnotationsImpl } from '../spec-annotation-tools.js';
import { specEditWithHolderImpl, type SpecSyncDeps } from '../spec-sync-tools.js';
import { releaseTextWriterFor } from '../spec-release-marks.js';
import { decideChangesInRelease, releaseLineEdit, releaseTextEdit, reviewMarkEdit } from '../../services/review-marks.js';
import { SpecReviewAnnotations } from 'tom_som_typescript_runtime';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SAMPLE = fs.readFileSync(path.resolve(EXT, '..', '..', 'ai_build', 'tom_som_dart_v0', 'documents', 'meridian_order_management.tomspecs.yaml'), 'utf8');
const ws = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261210_05a_rcy3b_props-')));
after(() => fs.rmSync(ws, { recursive: true, force: true }));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const IN_WORK = { version: '1.1.0', kind: 'minor', status: 'inWork', base: '1.0.0' };
const prm = (r: { version: string; kind: string; status: string; base?: string }): string =>
    `${prmText(r)}    CHI-ITEM-LST changeSet:\n      CHI-ITEM-1:\n        headline: |2-\n          Tenant export\n        content:\n          category: |2-\n            cFeature\n`;
let n = 0;
/** A file of the release folder `release` (its PRM as given), or outside any release; the sample by default. */
function fileIn(release: { version: string; kind: string; status: string; base?: string } | undefined, name = 'meridian.tomspecs.yaml', text = SAMPLE): string {
    const dir = release ? path.join(ws, `p${++n}`, 'releases', release.version) : path.join(ws, `plain${++n}`);
    fs.mkdirSync(path.join(dir, 'documents'), { recursive: true });
    if (release) { fs.writeFileSync(path.join(dir, 'app.prm.tomspecs.yaml'), prm(release)); }
    const file = release ? path.join(dir, 'documents', name) : path.join(dir, name);
    fs.writeFileSync(file, text);
    return file;
}

let active: string | undefined = 'CHI-ITEM-1';
const deps: SpecSyncDeps = {
    wsRoot: ws,
    store: new SomDocumentStore(SomModelService.instance, nodeSomDocumentIo),
    service: SomModelService.instance,
    memberAuthor: () => 'alice',
    activeChangeItems: () => active,
};
const run = async <T>(impl: (d: SpecToolDeps, input: T) => Promise<string>, input: T): Promise<Json> => JSON.parse(await impl(deps, input));
const content = (file: string, p = 'SBP/content'): string => deps.store.load(file).document.content(p) ?? '';
const marksOf = (file: string) => new SpecReviewAnnotations(deps.store.load(file).document).listMarks();
async function withoutItems<T>(fn: () => Promise<T>): Promise<T> {
    active = undefined;
    try { return await fn(); } finally { active = 'CHI-ITEM-1'; }
}

const ACD = 'SBP/assumptionsConstraintsDependencies/content';

/** A document with a proposal by bob in its summary and one by carol in its assumptions (review marks, no change item needed). */
async function withProposals(release = true): Promise<string> {
    const file = fileIn(release ? IN_WORK : undefined);
    await withoutItems(async () => {
        const first = await run(specSetContentImpl, { file, path: 'SBP/content', text: content(file).replace('Solution Blueprint', 'The Solution Blueprint'), marked: true, author: 'bob' });
        assert.equal(first.ok, true, JSON.stringify(first));
        const second = await run(specSetContentImpl, { file, path: ACD, text: content(file, ACD).replace('remains stable', 'stays stable'), marked: true, author: 'carol' });
        assert.equal(second.ok, true, JSON.stringify(second));
    });
    return file;
}

describe('accepted proposals in a release in work', () => {
    test('RELPROP-1: tomAi_specDecideMarks', async () => {
        const file = await withProposals();
        const proposals = marksOf(file).filter((m) => !m.releaseChange);
        assert.equal(proposals.length >= 2, true, JSON.stringify(marksOf(file).map((m) => m.markup)));
        const bob = proposals.find((m) => m.authors.includes('bob'))!;
        const accepted = await run(specDecideMarksImpl, { file, decisions: { [bob.id]: 'accept' } });
        assert.equal(accepted.ok, true, JSON.stringify(accepted));
        assert.deepEqual(accepted.changeMarks, { release: '1.1.0', changeItems: ['CHI-ITEM-1'] });
        const after = marksOf(file);
        assert.ok(after.some((m) => m.releaseChange && m.changeItems.includes('CHI-ITEM-1')), 'a release change mark');
        assert.ok(after.some((m) => !m.releaseChange && m.authors.includes('carol')), 'the other proposal stays');
        assert.equal(after.some((m) => !m.releaseChange && m.authors.includes('bob')), false, 'the accepted one is no proposal any more');
        assert.deepEqual(deps.store.load(file).document.changes('SBP'), ['CHI-ITEM-1']);

        const carol = after.find((m) => !m.releaseChange && m.authors.includes('carol'))!;
        const refused = await withoutItems(() => run(specDecideMarksImpl, { file, decisions: { [carol.id]: 'accept' } }));
        assert.equal(refused.code, 'noActiveChangeItem');
        const rejected = await withoutItems(() => run(specDecideMarksImpl, { file, decisions: { [carol.id]: 'reject' } }));
        assert.equal(rejected.ok, true, 'a rejection needs no change item');
        assert.equal(marksOf(file).some((m) => m.authors.includes('carol')), false);

        const all = await withProposals();
        assert.equal((await run(specDecideMarksImpl, { file: all, all: 'accept' })).ok, true);
        assert.equal(marksOf(all).every((m) => m.releaseChange), true, 'every proposal now a release change mark');

        const plain = await withProposals(false);
        const plainBob = marksOf(plain).find((m) => m.authors.includes('bob'))!;
        const outside = await run(specDecideMarksImpl, { file: plain, decisions: { [plainBob.id]: 'accept' } });
        assert.equal(outside.changeMarks, undefined);
        assert.equal(marksOf(plain).some((m) => m.releaseChange), false, 'outside a release: plain');
    });

    test('RELPROP-2: remove all annotations, and a batch', async () => {
        const file = await withProposals();
        const comment = await run(specInsertCommentImpl, { file, path: 'SBP/content', text: 'Why?', afterParagraph: 0 });
        assert.equal(comment.ok, true, JSON.stringify(comment));
        const removed = await run(specRemoveAllAnnotationsImpl, { file });
        assert.equal(removed.ok, true, JSON.stringify(removed));
        const after = marksOf(file);
        assert.ok(after.length > 0 && after.every((m) => m.releaseChange), 'the proposals are release change marks, kept');
        assert.equal(new SpecReviewAnnotations(deps.store.load(file).document).list().some((a) => a.kind === 'comment'), false, 'the comment removed');
        const second = await withProposals();
        assert.equal((await withoutItems(() => run(specRemoveAllAnnotationsImpl, { file: second }))).code, 'noActiveChangeItem');

        const batch = await withProposals();
        const id = marksOf(batch).find((m) => m.authors.includes('bob'))!.id;
        const r = await run(specApplyEditsImpl, { file: batch, edits: [{ op: 'decideMarks', decisions: { [id]: 'accept' } }] });
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.ok(marksOf(batch).some((m) => m.releaseChange));
        assert.equal((await withoutItems(() => run(specApplyEditsImpl, { file: batch, edits: [{ op: 'decideMarks', all: 'accept' }] }))).code, 'noActiveChangeItem');
    });

    test('RELPROP-3: the MD Browser\'s text writes', () => {
        const md = fileIn(IN_WORK, 'meridian.tomspecs.md', '# Doc\n');
        const writerFor = releaseTextWriterFor(deps, md);
        assert.ok(writerFor, 'a release in work: a writer factory');
        assert.equal(releaseTextWriterFor(deps, fileIn(undefined, 'x.md', '# x\n')), null, 'outside a release: plain');
        assert.throws(() => releaseTextWriterFor(deps, fileIn({ version: '1.0.1', kind: 'patch', status: 'released', base: '1.0.0' }, 'y.md', '# y\n')), /released/);

        const before = 'The system keeps two copies {++daily ++}{@carol}and logs.\n\n> ⬆️ **C-1** (bob): Why two?';
        const edited = releaseTextEdit(before, before.replace('two copies', 'three copies'), writerFor!);
        assert.equal(edited.ok, true, JSON.stringify(edited));
        assert.match((edited as { text: string }).text, /\{~~ two ~> three ~~\}\{@alice [^}]+\}\{#CHI-ITEM-1\}/);
        assert.match((edited as { text: string }).text, /\{\+\+daily \+\+\}\{@carol\}/, 'the untouched proposal stays');
        assert.match((edited as { text: string }).text, /C-1\*\* \(bob\): Why two\?/, 'the comment stays');
        const answer = releaseTextEdit(before, before.replace('Why two?', 'Why two? Agreed.'), () => { throw new Error('no writer needed'); });
        assert.deepEqual(answer, { ok: true, text: before.replace('Why two?', 'Why two? Agreed.') }, 'an annotation edit is plain');
        const mixed = releaseTextEdit(before, `${before.replace('two copies', 'three copies')}\n\n> ⬆️ **C-2** (al): new`, writerFor!);
        assert.match((mixed as { reason: string }).reason, /mixedEdit/);

        const file = `# Doc\n\n${before}\n`;
        const one = reviewMarkEdit(file, { startLine: 2, endLine: 5, expected: before, markup: '{++daily ++}{@carol}', occurrence: 0, decision: 'accept' }, writerFor!);
        assert.equal(one.ok, true, JSON.stringify(one));
        assert.match((one as { text: string }).text, /daily ?\+\+\}\{@alice [^}]+\}\{#CHI-ITEM-1\}/);
        const rejected = reviewMarkEdit(file, { startLine: 2, endLine: 5, expected: before, markup: '{++daily ++}{@carol}', occurrence: 0, decision: 'reject' }, () => { throw new Error('no writer needed'); });
        assert.equal(rejected.ok, true);
        assert.doesNotMatch((rejected as { text: string }).text, /daily/);
        assert.match(decideChangesInRelease('A {++x ++}{@c}b {--y --}{@d}c.', 'accept', writerFor!).text, /\{#CHI-ITEM-1\}/);
        assert.equal(decideChangesInRelease('A {++x ++}{@c}b {--y --}{@d}c.', 'accept', writerFor!, 'c').decided, 1, 'one member\'s');
        active = undefined;
        try {
            assert.throws(() => decideChangesInRelease('A {++x ++}{@c}b.', 'accept', writerFor!), /active-change-items/);
        } finally { active = 'CHI-ITEM-1'; }
    });

    test('RELPROP-4: the holder edit', async () => {
        const imports: string[][] = [];
        const derives: string[][] = [];
        const holderDeps = (): SpecSyncDeps => ({
            ...deps,
            runImport: async (args) => { imports.push(args); return { exitCode: 0, stdout: 'decode    OK\nimport    1 value(s)\nwritten   x\nrendition y\n', stderr: '' }; },
            runSync: async (_c, args) => { derives.push(args); return { exitCode: 0, stdout: '{"changes":[],"unresolved":[]}\n', stderr: '' }; },
        });
        const file = fileIn(IN_WORK);
        const r = JSON.parse(await specEditWithHolderImpl(holderDeps(), { file, editedRendition: '# edited\n', dryRun: true }));
        assert.equal(r.ok, true, JSON.stringify(r));
        const prmFile = path.join(path.dirname(path.dirname(file)), 'app.prm.tomspecs.yaml');
        for (const args of [imports.at(-1)!, derives.at(-1)!]) {
            assert.equal(args[args.indexOf('--prm') + 1], prmFile);
            assert.equal(args[args.indexOf('--change-items') + 1], 'CHI-ITEM-1');
        }
        assert.equal(derives.at(-1)!.includes('--unmarked'), false, 'in a release the copies are marked too');
        await specEditWithHolderImpl(holderDeps(), { file: fileIn(undefined), editedRendition: '# edited\n', dryRun: true });
        assert.equal(imports.at(-1)!.includes('--prm'), false);
        assert.ok(derives.at(-1)!.includes('--unmarked'), 'outside a release: as before');
    });

    test('RELPROP-5: an answer, an option pick and a proposed answer in a release in work', () => {
        const md = fileIn(IN_WORK, 'answers.tomspecs.md', '# Doc\n');
        const writerFor = releaseTextWriterFor(deps, md)!;
        const noWriter = (): never => { throw new Error('no writer needed: an annotation edit is plain'); };
        const file = [
            '# Doc', '', 'Orders are kept for ten years.', '',
            '> **❓ RQ-1 — retention:** Is ten years right?', '> - (a) yes', '> - (b) no', '>', '> **Answer:**', '',
        ].join('\n');
        // The page posts the Answer line alone (startLine = the **Answer:** line).
        const answerLine = 8;
        const answered = releaseLineEdit(file, { startLine: answerLine, endLine: answerLine + 1, expected: '> **Answer:**', replacement: '> **Answer (2026-11-20T09:30+01:00):** (a) ten years is the legal minimum' }, noWriter);
        assert.deepEqual(answered, { ok: true, text: '> **Answer (2026-11-20T09:30+01:00):** (a) ten years is the legal minimum' }, 'an answer: plain');
        // The fragment alone looked like a text edit (the bug): the old decision marks it.
        assert.match((releaseTextEdit('> **Answer:**', '> **Answer:** (a)', writerFor) as { text: string }).text, /\{#CHI-ITEM-1\}/, 'the fragment alone is no question block: marked');
        const picked = releaseLineEdit(file, { startLine: answerLine, endLine: answerLine + 1, expected: '> **Answer:**', replacement: '> **Answer:** (b)' }, noWriter);
        assert.deepEqual(picked, { ok: true, text: '> **Answer:** (b)' }, 'an option pick: plain');
        const proposed = releaseLineEdit(file, { startLine: answerLine, endLine: answerLine + 1, expected: '> **Answer:**', replacement: '> **Answer:**\n>\n> **Proposed answer** (agent, 2026-12-17): (a) the law asks for ten years' }, noWriter);
        assert.equal(proposed.ok, true, JSON.stringify(proposed));
        assert.doesNotMatch((proposed as { text: string }).text, /\{~~|\{#CHI/, 'a proposed answer: plain');
        // A text edit outside the block is still a release change mark.
        const text = releaseLineEdit(file, { startLine: 2, endLine: 3, expected: 'Orders are kept for ten years.', replacement: 'Orders are kept for twelve years.' }, writerFor);
        assert.match((text as { text: string }).text, /\{~~ ten ~> twelve ~~\}\{@alice [^}]+\}\{#CHI-ITEM-1\}/);
    });
});
