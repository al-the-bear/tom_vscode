/**
 * The MD Browser's Export / Import of a readable rendition (src/tools/readable-exchange.ts), on the conformance
 * sample uam_access_hub.tomspecs.yaml in a temporary workspace, `md_export` replaced by a recording runner.
 *
 *   RX-1 the names: the document of record behind a rendition (its YAML when there is one), `<stem>.readable.md`,
 *        `.html`, `.pdf` beside it
 *   RX-2 export, `.readable.md` only: written beside the YAML through the strip (the readable header names the
 *        document and its revision; the stakeholder preset drops the comments), md_export not run
 *   RX-3 export to HTML and PDF: md_export run on the readable rendition (`-o`, `--format`; HTML with the MD
 *        Browser's folder, the Node and its environment); a failed run and a missing binary answer the error, the
 *        readable rendition still named as written
 *   RX-4 import: the preview of an edited copy (the value merged, Apply allowed) writes nothing; Apply writes the
 *        YAML and its rendition beside it (rendered as the store renders it); an unchanged copy has nothing to apply
 *   RX-5 import refusals: a copy with a section added is refused (canApply false); Apply after the document changed
 *        since the preview writes nothing; tomspecs refusing the merge writes nothing
 *   RX-6 the real tomspecs: Apply rewrites only the edited block scalar of the YAML (a one-line diff), and the
 *        rendition beside it follows
 *
 * RX-4 to RX-7 start from the readable rendition exported once per file (`resetExported`); RX-2 and RX-3 export.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub({});

import { SomModelService } from '../../services/som-model-service.js';
import { binaryFileName, setDartBinariesExtensionRoot } from '../../services/dartBinariesStatus.js';
import { getCurrentPlatform } from '../../utils/executableResolver.js';
import { SomDocumentStore } from '../../services/som-document-store.js';
import {
    STAKEHOLDER_PRESET, applyReadableImport, documentOfRecord, exchangeFile, exportReadable, previewReadableImport,
    type ReadableExchangeDeps,
} from '../readable-exchange.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
setDartBinariesExtensionRoot(EXT);
const TOMSPECS = path.join(EXT, 'bin', getCurrentPlatform(), binaryFileName('tomspecs'));
const SAMPLE = path.resolve(__dirname, '..', '..', '..', '..', '..', 'ai_build', 'tom_som_conformance', 'samples', 'uam_access_hub.tomspecs.yaml');
const ws = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'readable-exchange-')));
after(() => fs.rmSync(ws, { recursive: true, force: true }));
const store = new SomDocumentStore(SomModelService.instance);
const DOC = path.join(ws, 'specs', 'hub.tomspecs.yaml');
const RENDITION = DOC.replace(/\.yaml$/, '.md');
const READABLE = path.join(ws, 'specs', 'hub.readable.md');

function reset(): void {
    fs.mkdirSync(path.dirname(DOC), { recursive: true });
    fs.copyFileSync(SAMPLE, DOC);
    const loaded = store.load(DOC);
    fs.writeFileSync(RENDITION, store.render({ ...loaded, format: 'markdown' }));
    for (const f of [READABLE, READABLE.replace('.readable.md', '.html'), READABLE.replace('.readable.md', '.pdf')]) { fs.rmSync(f, { force: true }); }
}
/** A tomspecs merge standing in for the binary: the edited sentence written into the YAML copy, a rendition beside it. */
const fakeReadable: NonNullable<ReadableExchangeDeps['runReadable']> = async (args) => {
    const yaml = args[args.indexOf('--merge-onto') + 1];
    fs.writeFileSync(yaml, fs.readFileSync(yaml, 'utf8').replace('TAH manages tenants (clients)', 'TAH manages tenants (the clients)'));
    fs.writeFileSync(yaml.replace(/\.yaml$/, '.md'), '# rendition by tomspecs\n');
    return { exitCode: 0, stdout: 'merge     1 value(s)\n', stderr: '' };
};
function deps(runMdExport: ReadableExchangeDeps['runMdExport'] = () => Promise.reject(new Error('md_export not expected')), runReadable: ReadableExchangeDeps['runReadable'] = fakeReadable): ReadableExchangeDeps {
    return { spec: { wsRoot: ws, store, service: SomModelService.instance }, runMdExport, runReadable, extensionRoot: '/ext', node: { path: '/node', env: { ELECTRON_RUN_AS_NODE: '1' } }, gitShowFile: () => null }; // eslint-disable-line @typescript-eslint/naming-convention -- an environment variable
}
const readableOnly = { ...STAKEHOLDER_PRESET, format: 'readable' as const };
let exportedOnce: string | null = null;
/**
 * reset(), then the readable rendition beside it as `exportReadable` writes it. Exported once per file: the export
 * depends only on the sample (its header names the document's revision, the same after every reset); RX-2 and RX-3
 * test the export itself.
 */
async function resetExported(): Promise<string> {
    reset();
    if (exportedOnce === null) {
        const result = await exportReadable(deps(), RENDITION, readableOnly);
        assert.equal(result.ok, true, result.error);
        exportedOnce = fs.readFileSync(READABLE, 'utf8');
    } else {
        fs.writeFileSync(READABLE, exportedOnce);
    }
    return exportedOnce;
}

describe('readable rendition: export and import', () => {
    test('RX-1: the names', () => {
        assert.equal(documentOfRecord('/a/x.tomspecs.md', (f) => f === '/a/x.tomspecs.yaml'), '/a/x.tomspecs.yaml');
        assert.equal(documentOfRecord('/a/x.tomspecs.md', () => false), '/a/x.tomspecs.md', 'a SOM Markdown document of its own');
        assert.equal(documentOfRecord('/a/x.tomspecs.yaml'), '/a/x.tomspecs.yaml');
        assert.equal(exchangeFile('/a/tom_uam.qap.tomspecs.yaml', 'readable.md'), '/a/tom_uam.qap.readable.md');
        assert.equal(exchangeFile('/a/tom_uam.qap.tomspecs.md', 'pdf'), '/a/tom_uam.qap.pdf');
    });

    test('RX-2: export the readable rendition', async () => {
        reset();
        const result = await exportReadable(deps(), RENDITION, readableOnly);
        assert.equal(result.ok, true, result.error);
        assert.deepEqual(result.files, ['specs/hub.readable.md']);
        const text = fs.readFileSync(READABLE, 'utf8');
        assert.match(text, /^<!-- docspec: [^\n]+\n<!-- readable: drop=provenance,trace,editorial,aside,linked,derived,comments; headings=divs; of=hub\.tomspecs\.yaml@[0-9a-f]{64}/);
        assert.doesNotMatch(text, /> \*\*Answer:\*\*/, 'the comments and questions are dropped');
    });

    test('RX-3: HTML and PDF through md_export', async () => {
        reset();
        const calls: Array<{ args: string[]; env?: NodeJS.ProcessEnv }> = [];
        const writer: ReadableExchangeDeps['runMdExport'] = async (args, env) => {
            calls.push({ args, env });
            fs.writeFileSync(args[args.indexOf('-o') + 1], 'out');
            return { exitCode: 0, stdout: 'ok\n', stderr: '' };
        };
        const html = await exportReadable(deps(writer), RENDITION, { ...STAKEHOLDER_PRESET, format: 'html' });
        assert.equal(html.ok, true, html.error);
        assert.deepEqual(html.files, ['specs/hub.readable.md', 'specs/hub.html']);
        assert.deepEqual(calls[0].args, [READABLE, '-o', path.join(ws, 'specs', 'hub.html'), '--format', 'html', '--md-browser', '/ext', '--node', '/node']);
        assert.equal(calls[0].env?.ELECTRON_RUN_AS_NODE, '1');
        const pdf = await exportReadable(deps(writer), RENDITION, STAKEHOLDER_PRESET);
        assert.deepEqual(pdf.files, ['specs/hub.readable.md', 'specs/hub.pdf']);
        assert.deepEqual(calls[1].args, [READABLE, '-o', path.join(ws, 'specs', 'hub.pdf'), '--format', 'pdf']);
        assert.equal(calls[1].env, undefined, 'the PDF needs no Node');
        await exportReadable({ ...deps(writer), typst: '/opt/typst' }, RENDITION, STAKEHOLDER_PRESET);
        assert.deepEqual(calls[2].args.slice(-2), ['--typst', '/opt/typst'], 'the Typst the host found');

        calls.length = 0;
        const failed = await exportReadable(deps(async () => ({ exitCode: 1, stdout: '', stderr: 'typst not found\n' })), RENDITION, STAKEHOLDER_PRESET);
        assert.equal(failed.ok, false);
        assert.match(failed.error ?? '', /PDF export failed \(md_export exit 1\): typst not found/);
        assert.deepEqual(failed.files, ['specs/hub.readable.md'], 'the readable rendition is still there');
        const missing = await exportReadable(deps(() => Promise.reject(new Error('md_export is not bundled for this platform'))), RENDITION, STAKEHOLDER_PRESET);
        assert.match(missing.error ?? '', /PDF export: md_export is not bundled/);
    });

    test('RX-4: import — preview, then apply', async () => {
        const exported = await resetExported();
        const edited = exported.replace('TAH manages tenants (clients)', 'TAH manages tenants (the clients)');
        assert.notEqual(edited, exported, 'the sample holds the sentence edited');
        const before = fs.readFileSync(DOC, 'utf8');
        const preview = await previewReadableImport(deps(), RENDITION, edited);
        assert.equal(preview.ok, true, preview.error);
        assert.deepEqual([preview.file, preview.stale, preview.canApply, preview.merged.length, preview.conflicts.length, preview.refusals.length], ['specs/hub.tomspecs.yaml', false, true, 1, 0, 0]);
        assert.equal(fs.readFileSync(DOC, 'utf8'), before, 'the preview writes nothing');

        const applied = await applyReadableImport(deps(), RENDITION, edited, preview.revision!);
        assert.equal(applied.ok, true, applied.error);
        assert.deepEqual(applied.files, ['specs/hub.tomspecs.yaml', 'specs/hub.tomspecs.md']);
        assert.match(fs.readFileSync(DOC, 'utf8'), /TAH manages tenants \(the clients\)/);
        assert.equal(fs.readFileSync(RENDITION, 'utf8'), '# rendition by tomspecs\n', 'the rendition tomspecs wrote beside the YAML');

        const unchanged = await previewReadableImport(deps(), RENDITION, fs.readFileSync(READABLE, 'utf8').replace('(clients)', '(the clients)'));
        assert.equal(unchanged.ok, true);
        assert.equal(unchanged.merged.length, 0);
        assert.equal(unchanged.canApply, false, 'nothing to merge, nothing to apply');
    });

    test('RX-5: import refusals', async () => {
        const exported = await resetExported();
        const added = exported.replace(/\n(## [^\n]+\n)/, '\n## <!--[NEWSEC]--> A section added by a reader\n\nText.\n\n$1');
        const refused = await previewReadableImport(deps(), RENDITION, added);
        assert.equal(refused.ok, true, refused.error);
        assert.equal(refused.canApply, false);
        assert.deepEqual(refused.refusals.map((r) => r.code), ['rejected'], 'the parser rejects the unknown section; nothing may be written');
        assert.match(refused.refusals[0].message, /section id does not resolve/);

        const edited = exported.replace('TAH manages tenants (clients)', 'TAH manages tenants (the clients)');
        const preview = await previewReadableImport(deps(), RENDITION, edited);
        fs.appendFileSync(DOC, '\n');
        const late = await applyReadableImport(deps(), RENDITION, edited, preview.revision!);
        assert.equal(late.ok, false);
        assert.match(late.error ?? '', /changed since the preview/);

        // tomspecs refuses the merge: nothing is written.
        const again = (await resetExported()).replace('TAH manages tenants (clients)', 'TAH manages tenants (the clients)');
        const p2 = await previewReadableImport(deps(), RENDITION, again);
        const before = fs.readFileSync(DOC, 'utf8');
        const refusedRun = await applyReadableImport(deps(undefined, async () => ({ exitCode: 1, stdout: 'CONFLICT SBP/x — sentenceRemoved\n', stderr: '' })), RENDITION, again, p2.revision!);
        assert.equal(refusedRun.ok, false);
        assert.match(refusedRun.error ?? '', /tomspecs did not merge the copy \(exit 1\): CONFLICT SBP\/x/);
        assert.equal(fs.readFileSync(DOC, 'utf8'), before);
    });

    test('RX-7: a rendition of record holding an answer its YAML lacks is not overwritten', async () => {
        const edited = (await resetExported()).replace('TAH manages tenants (clients)', 'TAH manages tenants (the clients)');
        const answered = fs.readFileSync(RENDITION, 'utf8').replace(/\n## /, '\n\n> **❓ BQ-1 — Scope:** one?\n>\n> **Answer:** (a) yes, one each\n\n## ');
        assert.notEqual(answered, fs.readFileSync(RENDITION, 'utf8'));
        fs.writeFileSync(RENDITION, answered);
        const preview = await previewReadableImport(deps(), RENDITION, edited);
        const before = fs.readFileSync(DOC, 'utf8');
        let beside: string | null = null;
        const refusing: NonNullable<ReadableExchangeDeps['runReadable']> = async (args) => {
            const md = args[args.indexOf('--merge-onto') + 1].replace(/\.yaml$/, '.md');
            beside = fs.existsSync(md) ? fs.readFileSync(md, 'utf8') : null;
            return { exitCode: 2, stdout: '', stderr: 'LOST      answer BQ-1 in INSC: (a) yes, one each\nREFUSED   renditionHoldsReview: hub.tomspecs.md holds 1 review annotation(s)\n' };
        };
        const refused = await applyReadableImport(deps(undefined, refusing), RENDITION, edited, preview.revision!);
        assert.equal(beside, answered, 'tomspecs gets the rendition of record beside the copy');
        assert.equal(refused.ok, false);
        assert.match(refused.error ?? '', /holds review annotations its YAML lacks \(answer BQ-1 in INSC: \(a\) yes, one each\): import its answers first/);
        assert.equal(fs.readFileSync(DOC, 'utf8'), before);
        assert.equal(fs.readFileSync(RENDITION, 'utf8'), answered);
    });

    test('RX-6: the real tomspecs writes only the merged value', { skip: fs.existsSync(TOMSPECS) ? false : `no tomspecs at ${TOMSPECS}` }, async () => {
        // The document as the Dart runtime writes it (the sample is), and its rendition as tomspecs renders it.
        const edited = (await resetExported()).replace('TAH manages tenants (clients)', 'TAH manages tenants (the clients)');
        const before = fs.readFileSync(DOC, 'utf8').split('\n');
        const preview = await previewReadableImport(deps(), RENDITION, edited);
        const real = { ...deps(), runReadable: undefined };
        const applied = await applyReadableImport(real, RENDITION, edited, preview.revision!);
        assert.equal(applied.ok, true, applied.error);
        const after = fs.readFileSync(DOC, 'utf8').split('\n');
        const changed = after.filter((l, i) => l !== before[i]);
        assert.equal(after.length, before.length);
        assert.equal(changed.length, 1, `one line changed: ${changed.join(' | ').slice(0, 300)}`);
        assert.match(changed[0], /TAH manages tenants \(the clients\)/);
        assert.match(fs.readFileSync(RENDITION, 'utf8'), /TAH manages tenants \(the clients\)/);
    });
});
