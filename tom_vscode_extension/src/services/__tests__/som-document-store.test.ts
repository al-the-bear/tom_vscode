/**
 * SomDocumentStore — file-backed SOM documents (vsctsa2).
 *
 * Every spec tool loads a file into a SpecDocument, edits it, and saves it back
 * in the file's own format through this store. These tests use copies of the
 * Meridian sample in a temporary directory.
 *
 *   SD-1   a YAML file loads: format, root, stamp, editability, revision
 *   SD-2   rendering with the file's own stamp and review is byte-identical
 *   SD-3   the review pass: absent stays absent, `review: {}` stays, entries stay
 *   SD-3-B  the pass's presence is the runtime's decode, not a text match: a quoted `"review": {}` key survives a save,
 *          written as the file wrote it (a save keeps the file's layout where nothing changed)
 *   SD-4   save writes the file, keeps an older document's stamp (vscimpb206; `upgradeModelVersion` restamps it),
 *          returns the revision
 *   SD-5   a file changed since load is never overwritten (revision conflict)
 *   SD-6   dryRun writes nothing and returns the diff (the stamp line only with `upgradeModelVersion`)
 *   SD-7   a document dirty in an editor is refused
 *   SD-8   a newer same-major stamp and a cross-major stamp load read-only
 *   SD-9   the Meridian Markdown imports faithfully (tom_specs qrb8 fixed); a non-canonical file loads read-only
 *   SD-10  a faithful Markdown document round-trips and saves as Markdown
 *   SD-11  Markdown with parse rejections loads read-only, naming the lines
 *   SD-12  unknown format and unknown root are clear errors
 *   SD-13  save reports review entries whose path no longer resolves
 *   SD-14  peek identifies a document from its header, null for anything else
 *   SD-15  create writes an empty document that loads again, in both formats; an emptied YAML keeps its root
 *   SD-16  a save keeps the file's layout: in a file another encoder wrote (other key order, `|2-` blocks where
 *          this encoder writes plain), an edit changes only the edited value's lines and the stamp
 *   SD-17  an edit that reorders (a list item moved) writes the new order, the other values' text kept
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { SpecDocument, SpecEditor, SomEditability, yamlEncode } from 'tom_som_typescript_runtime';
import { SomModelService } from '../som-model-service.js';
import { SomDocumentStore, SomDocumentError, nodeSomDocumentIo } from '../som-document-store.js';
import { olderSameMajor, renderedMarkdown, stampOf, withStamp } from '../../tools/__tests__/_somSamples.js';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SAMPLES = path.resolve(EXT_ROOT, '..', '..', 'ai_build', 'tom_som_dart_v0', 'documents');
const MERIDIAN_YAML = fs.readFileSync(path.join(SAMPLES, 'meridian_order_management.tomspecs.yaml'), 'utf8');
// Rendered by this build's runtime: ai_build's committed .tomspecs.md may be in an older layout (_somSamples.ts).
const MERIDIAN_MD = renderedMarkdown(MERIDIAN_YAML);
/** The stamp ai_build's sample carries today; it moves with the model. */
const SAMPLE_STAMP = stampOf(MERIDIAN_YAML);

const service = new SomModelService();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'som-store-'));

/**
 * Meridian as another encoder writes it: its one-line workflow steps as `|2-`
 * blocks, and the first user category's `userType` before its `description`.
 */
function foreignMeridian(): string {
    return MERIDIAN_YAML
        .replace(/^( +)(SYTS-WORK-\d+): (.+)$/gm, '$1$2: |2-\n$1  $3')
        .replace(/^( +)(description: \|2-\n +Back-office staff[^\n]*\n)(\1userType: \|2-\n +Internal\n)/m, '$3$1$2');
}

/** The numbers of the lines of `before` that `after` does not have, by a line-set comparison. */
function linesGone(before: string, after: string): number[] {
    const kept = new Set(after.split('\n'));
    return before.split('\n').flatMap((l, i) => (kept.has(l) ? [] : [i]));
}

function write(name: string, text: string): string {
    const p = path.join(tmp, name);
    fs.writeFileSync(p, text);
    return p;
}

function store(isDirty?: (p: string) => boolean): SomDocumentStore {
    return new SomDocumentStore(service, { ...nodeSomDocumentIo, isDirty });
}

async function refusal(promise: Promise<unknown>): Promise<SomDocumentError> {
    try {
        await promise;
    } catch (e) {
        assert.ok(e instanceof SomDocumentError, `expected SomDocumentError, got ${String(e)}`);
        return e;
    }
    assert.fail('expected a refusal');
}

describe('SomDocumentStore', () => {
    test('SD-SET: a rendition links its set by file name alone, only where the other document holds the section; alone, nothing outside itself', () => {
        const dir = fs.mkdtempSync(path.join(tmp, 'set-'));
        fs.writeFileSync(path.join(dir, 'acme.sbp.tomspecs.yaml'), MERIDIAN_YAML);
        const rsp = new SpecDocument();
        const item = rsp.addListItem('RSP/functionalRequirements/FRE-REQU-LST', 'FRE-REQU-ORDER-CAPTURE');
        rsp.setHeadline(item, 'Order capture');
        const rspRoot = service.model.roots.find((r) => r.sectionId === 'RSP')!;
        fs.writeFileSync(path.join(dir, 'acme.rsp.tomspecs.yaml'), yamlEncode(rsp, service.metaTree(rspRoot.type), service.modelVersion, null));
        const loaded = store().load(path.join(dir, 'acme.sbp.tomspecs.yaml'));
        const md = store().renderInSet(loaded.document, loaded.root, path.join(dir, 'acme.sbp.tomspecs.md'));
        assert.match(md, /\]\(acme\.rsp\.tomspecs\.md#FRE-REQU-ORDER-CAPTURE\)/);
        const files = new Set([...md.matchAll(/\]\(([^)#\s]+)#/g)].map((m) => m[1]));
        assert.deepEqual([...files], ['acme.rsp.tomspecs.md'], 'the other document by its file name, no path');
        // A requirement the RSP lacks is held here only (SOM §11.11, since 1.31.1): its note says so and names no copy there.
        const lines = md.split('\n');
        const heading = lines.findIndex((l) => /^#+ <!--\[FRE-REQU-SYNC-PRICING\]/.test(l));
        assert.ok(heading >= 0, 'the requirement the RSP lacks is rendered');
        assert.equal(lines.slice(heading + 1).find((l) => l.trim() !== ''), '[Held only here, not in RSP]{.linked}', 'a requirement the RSP lacks: held only here');
        assert.ok(!md.includes('RSP FRE-REQU-SYNC-PRICING'), 'no note names a copy in the RSP');
        const alone = store().renderInSet(loaded.document, loaded.root, path.join(tmp, 'alone', 'x.tomspecs.md'));
        assert.doesNotMatch(alone, /\]\([^)#\s]+#/, 'alone: no link outside itself');
    });

    test('SD-1: a YAML file loads', () => {
        const p = write('sd1.tomspecs.yaml', MERIDIAN_YAML);
        const doc = store().load(p);
        assert.equal(doc.format, 'yaml');
        assert.equal(doc.root.sectionId, 'SBP');
        assert.equal(doc.stamp, SAMPLE_STAMP);
        assert.equal(doc.editability, SomEditability.editable);
        assert.equal(doc.readOnlyReason, null);
        assert.match(doc.revision, /^[0-9a-f]{64}$/);
        assert.equal(doc.document.content('SBP/content')?.startsWith('Solution Blueprint for the'), true);
    });

    test('SD-2: rendering with the file own stamp and review is byte-identical', () => {
        const doc = store().load(write('sd2.tomspecs.yaml', MERIDIAN_YAML));
        assert.equal(store().render(doc, { stamp: doc.stamp }), MERIDIAN_YAML);
    });

    test('SD-3: the review pass — absent, explicit empty, with entries', () => {
        const s = store();
        const absent = s.load(write('sd3a.tomspecs.yaml', MERIDIAN_YAML));
        assert.equal(absent.review, null);
        assert.ok(!s.render(absent, { stamp: absent.stamp }).includes('review:'), 'no review pass is added');

        const emptyText = `${MERIDIAN_YAML}review: {}\n`;
        const empty = s.load(write('sd3b.tomspecs.yaml', emptyText));
        assert.notEqual(empty.review, null, 'an explicit empty pass is present');
        assert.equal(Object.keys(empty.review as object).length, 0);
        assert.equal(s.render(empty, { stamp: empty.stamp }), emptyText);

        const fullText = `${MERIDIAN_YAML}review:\n  "SBP/content":\n    comment: |2-\n      Checked.\n    reviewed: true\n`;
        const full = s.load(write('sd3c.tomspecs.yaml', fullText));
        assert.equal(s.render(full, { stamp: full.stamp }), fullText);
    });

    test('SD-3-B: an explicit empty pass survives a save, however its key is written', async () => {
        const s = store();
        for (const [name, key] of [['sd3d.tomspecs.yaml', 'review'], ['sd3e.tomspecs.yaml', '"review"']]) {
            const p = write(name, `${MERIDIAN_YAML}${key}: {}\n`);
            const doc = s.load(p);
            assert.notEqual(doc.review, null, `${key}: the pass is present`);
            SpecEditor.forModel(doc.document, service.model).setValue('SBP/content', 'Replaced summary.');
            await s.save(doc);
            assert.ok(fs.readFileSync(p, 'utf8').endsWith(`\n${key}: {}\n`), `${key}: the saved file keeps the pass as written`);
            assert.notEqual(s.load(p).review, null, `${key}: and it reads back as present`);
        }
    });

    test('SD-4: save writes, keeps an older stamp and returns the new revision', async () => {
        const s = store();
        const older = olderSameMajor(service.modelVersion);
        const p = write('sd4.tomspecs.yaml', withStamp(MERIDIAN_YAML, older));
        const doc = s.load(p);
        SpecEditor.forModel(doc.document, service.model).setValue('SBP/content', 'Replaced summary.');
        const result = await s.save(doc);
        assert.equal(result.written, true);
        const onDisk = fs.readFileSync(p, 'utf8');
        assert.equal(onDisk, result.text);
        assert.match(onDisk, new RegExp(`modelVersion: "${older}"`), 'the document keeps its stamp');
        assert.equal(doc.stamp, older, 'the loaded document carries what was written');
        const again = s.load(p);
        assert.equal(again.document.content('SBP/content'), 'Replaced summary.');
        assert.equal(again.revision, result.revision);
        assert.equal(doc.revision, result.revision, 'the loaded document follows its own save');
        assert.ok(!fs.readdirSync(tmp).some((f) => f.includes('.tmp-')), 'no temp file left behind');
        assert.equal(again.stamp, older);
        assert.equal(again.readOnlyReason, null, 'still editable');
        // On request: restamped with the model version.
        SpecEditor.forModel(again.document, service.model).setValue('SBP/content', 'Upgraded.');
        const upgraded = await s.save(again, { upgradeModelVersion: true });
        assert.match(fs.readFileSync(p, 'utf8'), new RegExp(`modelVersion: "${service.modelVersion}"`), 'upgradeModelVersion restamps');
        assert.match(upgraded.text, /Upgraded\./);
        assert.equal(again.stamp, service.modelVersion);
    });

    test('SD-5: a file changed since load is never overwritten', async () => {
        const s = store();
        const p = write('sd5.tomspecs.yaml', MERIDIAN_YAML);
        const doc = s.load(p);
        fs.writeFileSync(p, `${MERIDIAN_YAML}# changed by someone else\n`);
        const err = await refusal(s.save(doc));
        assert.equal(err.code, 'revisionConflict');
        assert.match(fs.readFileSync(p, 'utf8'), /changed by someone else/);

        const fresh = s.load(p);
        const err2 = await refusal(s.save(fresh, { expectedRevision: 'deadbeef' }));
        assert.equal(err2.code, 'revisionConflict');
    });

    test('SD-6: dryRun writes nothing and returns the diff', async () => {
        const s = store();
        // An older stamp: a save keeps it, so only the edit is in the diff; with upgradeModelVersion the stamp line too.
        const older = olderSameMajor(service.modelVersion);
        const original = withStamp(MERIDIAN_YAML, older);
        const p = write('sd6.tomspecs.yaml', original);
        const doc = s.load(p);
        SpecEditor.forModel(doc.document, service.model).setValue('SBP/content', 'Dry run.');
        const result = await s.save(doc, { dryRun: true });
        assert.equal(result.written, false);
        assert.equal(fs.readFileSync(p, 'utf8'), original);
        assert.match(result.diff, /^\+ {6}Dry run\.$/m);
        assert.ok(!/^[-+]modelVersion/m.test(result.diff), 'the stamp stays');
        const upgrade = await s.save(doc, { dryRun: true, upgradeModelVersion: true });
        assert.equal(fs.readFileSync(p, 'utf8'), original);
        assert.ok(upgrade.diff.includes(`-modelVersion: "${older}"`), 'upgradeModelVersion: the old stamp goes');
        assert.ok(upgrade.diff.includes(`+modelVersion: "${service.modelVersion}"`), 'the model version comes');
    });

    test('SD-7: a document dirty in an editor is refused', async () => {
        const p = write('sd7.tomspecs.yaml', MERIDIAN_YAML);
        const s = store((file) => file === p);
        const err = await refusal(s.save(s.load(p)));
        assert.equal(err.code, 'dirtyInEditor');
    });

    test('SD-8: newer same-major and cross-major stamps load read-only', async () => {
        const s = store();
        const newer = s.load(write('sd8a.tomspecs.yaml', withStamp(MERIDIAN_YAML, '1.99')));
        assert.equal(newer.editability, SomEditability.rejectedNewerMinor);
        assert.match(newer.readOnlyReason ?? '', /1\.99.*1\.\d+/);
        const err = await refusal(s.save(newer));
        assert.equal(err.code, 'readOnly');

        const cross = s.load(write('sd8b.tomspecs.yaml', withStamp(MERIDIAN_YAML, '2.0')));
        assert.equal(cross.editability, SomEditability.readOnlyCrossMajor);
        assert.ok(cross.readOnlyReason);
    });

    test('SD-9: Markdown fidelity — the sample is faithful, a non-canonical file is read-only', async () => {
        const s = store();
        const doc = s.load(write('sd9.md', MERIDIAN_MD));
        assert.equal(doc.format, 'markdown');
        assert.deepEqual(doc.fidelityProblems, []);
        assert.equal(doc.readOnlyReason, null);
        // A file that does not re-render as itself would be rewritten by a save, so it is refused.
        const odd = s.load(write('sd9-odd.md', MERIDIAN_MD.replace('\n\n## ', '\n\n\n## ')));
        assert.match(odd.fidelityProblems.join('\n'), /does not reproduce the file/);
        assert.match(odd.readOnlyReason ?? '', /rewrite it/);
        assert.equal((await refusal(s.save(odd))).code, 'readOnly');
    });

    test('SD-10: a faithful Markdown document round-trips and saves as Markdown', async () => {
        const s = store();
        const source = new SpecDocument();
        SpecEditor.forModel(source, service.model).setValue('SBP/content', 'A small blueprint.');
        const text = source.toMarkdown(service.model, 'D00SolutionBlueprint');
        const p = write('sd10.md', text);
        const doc = s.load(p);
        assert.deepEqual(doc.fidelityProblems, []);
        assert.equal(doc.readOnlyReason, null);
        assert.equal(doc.stamp, service.modelVersion);
        assert.equal(s.render(doc, { stamp: doc.stamp }), text);
        SpecEditor.forModel(doc.document, service.model).setValue('SBP/content', 'An edited blueprint.');
        await s.save(doc);
        const saved = fs.readFileSync(p, 'utf8');
        assert.match(saved, /^<!-- docspec: solution-blueprint\/\d+\.\d+ -->/);
        assert.match(saved, /An edited blueprint\./);
    });

    test('SD-11: Markdown with parse rejections loads read-only', async () => {
        const s = store();
        const source = new SpecDocument();
        SpecEditor.forModel(source, service.model).setValue('SBP/content', 'Body.');
        const text = `${source.toMarkdown(service.model, 'D00SolutionBlueprint')}\n## <!--[NOPE]--> Not a section\n\nStray text.\n`;
        const doc = s.load(write('sd11.md', text));
        assert.ok(doc.rejections.length > 0);
        assert.match(doc.readOnlyReason ?? '', /rejected/);
        assert.equal((await refusal(s.save(doc))).code, 'readOnly');
    });

    test('SD-12: unknown format and unknown root are clear errors', () => {
        const s = store();
        assert.throws(() => s.load(write('sd12.txt', 'hello')), (e: unknown) => e instanceof SomDocumentError && e.code === 'unknownFormat');
        assert.throws(() => s.load(write('sd12.tomspecs.yaml', MERIDIAN_YAML.replace('SBP D00SolutionBlueprint:', 'ZZZ Nothing:'))),
            (e: unknown) => e instanceof SomDocumentError && e.code === 'unknownRoot');
        assert.throws(() => s.load(path.join(tmp, 'missing.tomspecs.yaml')), (e: unknown) => e instanceof SomDocumentError && e.code === 'notFound');
    });

    test('SD-13: save reports review entries whose path no longer resolves', async () => {
        const s = store();
        const text = `${MERIDIAN_YAML}review:\n  "SBP/noSuchSection":\n    comment: ok\n`;
        const doc = s.load(write('sd13.tomspecs.yaml', text));
        const result = await s.save(doc, { dryRun: true });
        assert.deepEqual(result.staleReviewPaths, ['SBP/noSuchSection']);
    });

    test('SD-14: peek identifies a document from its header, null for anything else', () => {
        const s = store();
        const yaml = s.peek(write('sd14.tomspecs.yaml', MERIDIAN_YAML));
        assert.deepEqual([yaml?.format, yaml?.root.sectionId, yaml?.stamp, yaml?.editability, yaml?.versionReason],
            ['yaml', 'SBP', SAMPLE_STAMP, SomEditability.editable, null]);
        const md = s.peek(write('sd14.md', MERIDIAN_MD));
        assert.deepEqual([md?.format, md?.root.sectionId, md?.stamp], ['markdown', 'SBP', stampOf(MERIDIAN_MD)]);
        const newer = s.peek(write('sd14n.tomspecs.yaml', withStamp(MERIDIAN_YAML, '1.99')));
        assert.equal(newer?.editability, SomEditability.rejectedNewerMinor);
        assert.match(newer?.versionReason ?? '', /1\.99/);
        assert.equal(s.peek(write('sd14-plain.md', '# Notes\n\ntext\n')), null);
        assert.equal(s.peek(write('sd14-plain.yaml', 'key: value\n')), null);
        assert.equal(s.peek(write('sd14-unknown.tomspecs.yaml', MERIDIAN_YAML.replace('SBP D00SolutionBlueprint:', 'ZZZ Nothing:'))), null);
        assert.equal(s.peek(path.join(tmp, 'missing.tomspecs.yaml')), null);
        assert.equal(s.peek(write('sd14.txt', 'x')), null);
    });

    test('SD-16: a save keeps the file layout', async () => {
        const s = store();
        const foreign = foreignMeridian();
        assert.notEqual(foreign, MERIDIAN_YAML);
        assert.match(foreign, /SYTS-WORK-1: \|2-\n/);
        const p = write('sd16.tomspecs.yaml', foreign);
        const doc = s.load(p);
        assert.notEqual(s.render(doc, { stamp: doc.stamp }), foreign, 'the encoder alone would rewrite it');
        SpecEditor.forModel(doc.document, service.model).setValue('SBP/content', 'Replaced summary.');
        const result = await s.save(doc, { dryRun: true });
        await s.save(doc);
        const after = fs.readFileSync(p, 'utf8');
        const lines = foreign.split('\n');
        const stampLine = lines.findIndex((l) => l.startsWith('modelVersion: '));
        // The stamp lines change only while the sample carries an older stamp than the model (2: out and in).
        const stampMoved = !after.split('\n').includes(lines[stampLine]);
        assert.equal(result.diff.split('\n').filter((l) => /^[-+]/.test(l) && !/^(---|\+\+\+) /.test(l)).length, (stampMoved ? 2 : 0) + 7 + 1,
            'the stamp (2, when it moves) and the value (7 out, 1 in)');
        const value = new Set(Array.from({ length: 7 }, (_, k) => lines.indexOf('    content: |2-') + 1 + k));
        assert.deepEqual(linesGone(foreign, after).filter((i) => i !== stampLine && !value.has(i)), [], 'nothing else changed');
        assert.match(after, /SYTS-WORK-1: \|2-\n/, 'the file\'s scalar style');
        assert.ok(after.indexOf('userType: |2-') < after.indexOf('description: |2-\n                Back-office'), 'the file\'s key order');
        assert.equal(s.load(p).document.content('SBP/content'), 'Replaced summary.');
    });

    test('SD-17: a moved list item', async () => {
        const s = store();
        const foreign = foreignMeridian();
        const p = write('sd17.tomspecs.yaml', foreign);
        const doc = s.load(p);
        const list = 'SBP/introductionAndScope/systemDescription/UCE-USER-LST-1/SYTS-SYST-LST-1';
        doc.document.moveListItem(service.model, `${list}/SYTS-WORK-LST-3`, 0, null);
        await s.save(doc);
        const after = fs.readFileSync(p, 'utf8');
        assert.ok(after.indexOf('SYTS-WORK-3: |2-') < after.indexOf('SYTS-WORK-1: |2-'), 'the new order, in the file\'s style');
        assert.ok(after.indexOf('userType: |2-') < after.indexOf('description: |2-\n                Back-office'), 'the other values keep the file\'s layout');
        const again = s.load(p);
        assert.equal(s.render(again), s.render(doc), 'the file holds the edited document');
    });

    test('SD-15: create, and an empty YAML document keeps its root', async () => {
        const s = store();
        const yamlPath = path.join(tmp, 'sd15', 'new.tomspecs.yaml');
        const created = await s.create(yamlPath, 'SBP');
        assert.match(fs.readFileSync(yamlPath, 'utf8'), /^document:\n {2}SBP D00SolutionBlueprint: \{\}$/m);
        assert.equal(created.root.sectionId, 'SBP');
        assert.equal(created.stamp, service.modelVersion);
        assert.equal(created.readOnlyReason, null);
        await assert.rejects(s.create(yamlPath, 'SBP'), (e: unknown) => e instanceof SomDocumentError && e.code === 'exists');

        const md = await s.create(path.join(tmp, 'sd15', 'new.md'), 'D00SolutionBlueprint');
        assert.deepEqual(md.fidelityProblems, []);
        assert.equal(md.readOnlyReason, null);

        const full = s.load(write('sd15-full.tomspecs.yaml', MERIDIAN_YAML));
        full.document.removeValuesUnder('SBP');
        await s.save(full);
        const again = s.load(full.filePath);
        assert.equal(again.root.sectionId, 'SBP', 'a document cleared to nothing can still be loaded');
        assert.equal(again.document.isEmpty, true);
    });
});
