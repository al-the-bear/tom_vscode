/**
 * The MD Browser's Export and Import of a TomSpecs document's readable rendition (reading_view Phase 06,
 * `_ai/quests/tom_specs/ideas/reading_view/reading_view.docspecs.md`, part *The MD Browser* BP-8): the host side of
 * the page's `readableExport` / `readableImport` messages (doc/md_browser_page_protocol.md, capability
 * `readableExchange`).
 *
 * - **Export:** the `<stem>.readable.md` of the document of record, written through the strip of
 *   `tomAi_specRender` (its switches: drop / unmark / appendix, appendix references, heading divs; the readable
 *   header names the document, its revision and commit, so an edited copy can come back), and from it HTML or PDF
 *   through `tom_md_export`'s `md_export` (HTML with the MD Browser's own renderer, PDF through Typst).
 * - **Import:** a changed `.readable.md` of the same document merged back with the TypeScript runtime's
 *   `SpecStripMerge.merge` (`mergeStrippedValue` per value, SOM §11.10): first a preview — the values merged, the
 *   pieces put back after an edited run (`PLACED`, for an author to check), the conflicts and refusals — then, on
 *   the reader's go, the write: the same merge by `tomspecs :spec-readable --merge-onto … --write` on copies (the
 *   Dart runtime rewrites only the merged block scalars of the YAML; the TypeScript encoder would rewrite the whole
 *   file), and the YAML and its rendition written back through the store's checks (a document changed since the
 *   preview is refused). A copy exported from an older revision merges three-way from the commit its header names.
 *
 * vscode-free: the binary run and the extension root are dependencies.
 */

import * as fs from 'fs';
import * as path from 'path';
import { SpecStripMerge, specStripMergeLabel, type SpecDocument, type SpecReadableSource, type SpecStripMergeResult, type SpecStripValueRef } from 'tom_som_typescript_runtime';
import type { BinaryRun } from '../services/dartBinariesStatus';
import { runClitool } from '../services/tomspecsCalls';
import { loadDocument, resolveInput, toWorkspacePath, type SpecToolDeps } from './spec-tool-common';
import { specRenderImpl } from './spec-validate-tools';
import { withScratch } from './spec-staging';

/** The kinds a readable rendition strips (the runtime's specStripKindNames; `comments` is drop-only). */
export const READABLE_KINDS = ['provenance', 'trace', 'editorial', 'aside', 'linked', 'derived', 'comments'] as const;

/** The switches of an export (`tomspecs :spec-readable`'s, as tomAi_specRender takes them). */
export interface ReadableExportOptions {
    drop: string[];
    unmark: string[];
    appendix: string[];
    appendixReferences: boolean;
    headingDivs: boolean;
    /** `readable`: the `.readable.md` only; `html` / `pdf`: that too, then the page or the PDF from it. */
    format: 'readable' | 'html' | 'pdf';
}

/** The stakeholder preset (reading_view part *The clean export*): every secondary kind and the annotations dropped, deep headings as divs. */
export const STAKEHOLDER_PRESET: ReadableExportOptions = {
    drop: ['all'], unmark: [], appendix: [], appendixReferences: false, headingDivs: true, format: 'pdf',
};

export interface ReadableExchangeDeps {
    spec: SpecToolDeps;
    /** Run `md_export` with `args`; rejects when the binary is missing (DartBinaryMissing). */
    runMdExport: (args: string[], env?: NodeJS.ProcessEnv) => Promise<BinaryRun>;
    /** The extension folder whose MD Browser renders the HTML export (`--md-browser`). */
    extensionRoot: string;
    /** The Node the HTML export runs the renderer with, and the environment it needs (VS Code's own: ELECTRON_RUN_AS_NODE). */
    node?: { path: string; env?: NodeJS.ProcessEnv };
    /** The Typst binary the PDF export runs (`--typst`), when the host found one; else md_export looks itself (layer, PATH). */
    typst?: string;
    /** `git show <commit>:<path>` for a three-way merge; default the runtime's. */
    gitShowFile?: (commit: string, filePath: string) => string | null;
    /**
     * Run `tomspecs :spec-readable <args>` (the merge back that writes, `--merge-onto … --write`): the Dart runtime
     * rewrites only the merged block scalars of the YAML and its rendition beside it. Default the bundled tomspecs.
     */
    runReadable?: (args: string[], cwd: string) => Promise<BinaryRun>;
}

/**
 * The document of record behind a shown file: a rendition `<stem>.tomspecs.md` with its YAML beside is that YAML;
 * anything else is the file itself (a SOM `*.tomspecs.md` without YAML, a `*.tomspecs.yaml`).
 */
export function documentOfRecord(file: string, exists: (f: string) => boolean = fs.existsSync): string {
    if (/\.tomspecs\.md$/.test(file)) {
        const yaml = file.replace(/\.md$/, '.yaml');
        if (exists(yaml)) { return yaml; }
    }
    return file;
}

/** `<stem>.readable.md` (and `.html` / `.pdf`) beside the document of record, `<stem>` without `.tomspecs`. */
export function exchangeFile(doc: string, ext: 'readable.md' | 'html' | 'pdf'): string {
    const stem = path.basename(doc).replace(/\.tomspecs\.(yaml|md)$/, '').replace(/\.(yaml|md)$/, '');
    return path.join(path.dirname(doc), `${stem}.${ext}`);
}

export interface ReadableExportResult {
    ok: boolean;
    error?: string;
    /** Workspace-relative paths of what was written, the readable rendition first. */
    files: string[];
    /** The strip's counts (per kind, values changed, kept places) for the notification. */
    report?: string[];
}

/** Write the readable rendition of the document behind `file`, and the HTML or PDF from it. */
export async function exportReadable(deps: ReadableExchangeDeps, file: string, options: ReadableExportOptions): Promise<ReadableExportResult> {
    const doc = documentOfRecord(resolveInput(deps.spec, file));
    const rendered = JSON.parse(await specRenderImpl(deps.spec, {
        file: doc, drop: options.drop, unmark: options.unmark, appendix: options.appendix,
        appendixReferences: options.appendixReferences, headingDivs: options.headingDivs,
    })) as { ok: boolean; error?: string; markdown?: string; report?: string[] };
    if (!rendered.ok || typeof rendered.markdown !== 'string') {
        return { ok: false, error: rendered.error ?? 'The readable rendition could not be written.', files: [] };
    }
    const readable = exchangeFile(doc, 'readable.md');
    writeAtomic(readable, rendered.markdown);
    const files = [toWorkspacePath(deps.spec, readable)];
    if (options.format === 'readable') { return { ok: true, files, report: rendered.report }; }
    const out = exchangeFile(doc, options.format);
    const args = [readable, '-o', out, '--format', options.format];
    if (options.format === 'html') {
        args.push('--md-browser', deps.extensionRoot);
        if (deps.node) { args.push('--node', deps.node.path); }
    } else if (deps.typst) {
        args.push('--typst', deps.typst);
    }
    let run: BinaryRun;
    try {
        run = await deps.runMdExport(args, options.format === 'html' ? deps.node?.env : undefined);
    } catch (e) {
        return { ok: false, error: `${options.format.toUpperCase()} export: ${(e as Error).message}`, files };
    }
    if (run.exitCode !== 0 || !fs.existsSync(out)) {
        const why = `${run.stderr}\n${run.stdout}`.trim().split('\n').filter(Boolean).slice(-3).join(' ');
        return { ok: false, error: `${options.format.toUpperCase()} export failed (md_export exit ${run.exitCode})${why ? `: ${why}` : ''}`, files };
    }
    return { ok: true, files: [...files, toWorkspacePath(deps.spec, out)], report: rendered.report };
}

/** One entry of an import preview, as the page lists it. */
export interface ReadableImportEntry { label: string; code?: string; message: string; excerpts?: { original: string; exported: string; edited: string } }

export interface ReadableImportPreview {
    ok: boolean;
    error?: string;
    /** The document the copy merges onto (workspace-relative) and its revision, checked again on apply. */
    file: string;
    revision?: string;
    /** Merged three-way from the original at the export (the document changed since). */
    stale: boolean;
    merged: ReadableImportEntry[];
    placed: ReadableImportEntry[];
    conflicts: ReadableImportEntry[];
    refusals: ReadableImportEntry[];
    /** Whether Apply may write: merged values and no conflicts or refusals. */
    canApply: boolean;
}

/** The merge of `edited` (a `.readable.md` text) onto the document behind `file`, with the loaded document. */
function mergeOnto(deps: ReadableExchangeDeps, file: string, edited: string): Promise<{ loaded: ReturnType<typeof loadDocument>; result: SpecStripMergeResult }> {
    const doc = documentOfRecord(resolveInput(deps.spec, file));
    const loaded = loadDocument(deps.spec, doc);
    const model = deps.spec.service.model;
    const plain = loaded.document.toMarkdown(model, loaded.root.type);
    const schemaId = /^<!-- docspec: ([^/\s]+)\/\S+ -->/.exec(plain)?.[1] ?? null;
    const schema = schemaId && deps.spec.service.schemaIds.includes(schemaId) ? deps.spec.service.schema(schemaId) : null;
    const gitShow = deps.gitShowFile ?? ((commit: string, f: string) => SpecStripMerge.gitShowFile(commit, f));
    return withScratch(deps.spec, async (dir) => {
        // The original as the header's commit held it, for a copy exported from an older revision.
        const loadBase = (source: SpecReadableSource): SpecDocument | null => {
            if (!source.commit) { return null; }
            const text = gitShow(source.commit.replace(/\+dirty$/, ''), loaded.filePath);
            if (text === null) { return null; }
            const base = path.join(dir, path.basename(loaded.filePath));
            fs.writeFileSync(base, text);
            try { return deps.spec.store.load(base).document; } catch { return null; }
        };
        const result = SpecStripMerge.merge(loaded.document, edited, {
            model, schema, rootType: loaded.root.type, currentRevision: loaded.revision,
            fileStem: path.basename(loaded.filePath).replace(/\.tomspecs\.(yaml|md)$/, ''), loadBase,
        });
        return { loaded, result };
    }, 'tom-readable-merge-');
}

/** What merging `edited` onto the document behind `file` would do; writes nothing. */
export async function previewReadableImport(deps: ReadableExchangeDeps, file: string, edited: string): Promise<ReadableImportPreview> {
    try {
        const { loaded, result } = await mergeOnto(deps, file, edited);
        const merged = result.merged.map((m) => ({ label: labelOf(m.ref), message: `${m.restored} piece${m.restored === 1 ? '' : 's'} put back` }));
        const placed = result.merged.flatMap((m) => m.placed.map((p) => ({
            label: labelOf(m.ref), message: `${p.piece.labels.join(', ') || 'a piece'} put back after the edited text — check it: ${excerpt(p.piece.removed)}`,
        })));
        const conflicts = result.conflicts.map((c) => ({
            label: c.ref ? labelOf(c.ref) : '(document)', code: c.code, message: c.message,
            excerpts: { original: c.excerptO, exported: c.excerptB, edited: c.excerptE },
        }));
        const refusals = result.refusals.map((r) => ({ label: r.path, code: r.code, message: r.message }));
        return {
            ok: true, file: toWorkspacePath(deps.spec, loaded.filePath), revision: loaded.revision, stale: result.stale,
            merged, placed, conflicts, refusals,
            canApply: result.ok && result.document !== null && merged.length > 0,
        };
    } catch (e) {
        return { ok: false, error: (e as Error).message, file: file, stale: false, merged: [], placed: [], conflicts: [], refusals: [], canApply: false };
    }
}

/**
 * Merge `edited` onto the document behind `file` and write it — refused, nothing written, when the document changed
 * since `revision` (the preview's), while the merge has conflicts or refusals, or when the document is dirty in an
 * editor. A YAML document of record is merged by `tomspecs :spec-readable --merge-onto … --write` on copies (the
 * same merge, SOM §11.10, in the Dart runtime, which rewrites only the merged block scalars and renders the
 * rendition beside it), and the copies are written back through the store; a SOM Markdown document without YAML is
 * merged and rendered here.
 */
export async function applyReadableImport(deps: ReadableExchangeDeps, file: string, edited: string, revision: string): Promise<{ ok: boolean; error?: string; files: string[] }> {
    try {
        const { loaded, result } = await mergeOnto(deps, file, edited);
        if (loaded.revision !== revision) {
            return { ok: false, error: `${path.basename(loaded.filePath)} changed since the preview. Import it again.`, files: [] };
        }
        if (!result.ok || !result.document) {
            return { ok: false, error: `The copy does not merge: ${result.report.slice(0, 3).join(' ')}`, files: [] };
        }
        const store = deps.spec.store;
        if (loaded.format !== 'yaml') {
            await store.writeText(loaded.filePath, store.render({ ...loaded, document: result.document }), { baseRevision: loaded.revision, expectedRevision: revision });
            return { ok: true, files: [toWorkspacePath(deps.spec, loaded.filePath)] };
        }
        const runReadable = deps.runReadable ?? ((args: string[], cwd: string) => runClitool({ tool: 'spec', args: ['readable', ...args] }, { cwd, timeoutMs: 10 * 60 * 1000 }));
        return await withScratch(deps.spec, async (dir) => {
            const yaml = path.join(dir, path.basename(loaded.filePath));
            const md = yaml.replace(/\.yaml$/, '.md');
            const editedFile = path.join(dir, 'edited.readable.md');
            fs.writeFileSync(yaml, loaded.text);
            // The rendition of record beside the copy: tomspecs refuses to write over it while it holds review annotations
            // the YAML lacks (`renditionHoldsReview`).
            const recordMd = loaded.filePath.replace(/\.yaml$/, '.md');
            if (fs.existsSync(recordMd)) { fs.copyFileSync(recordMd, md); }
            fs.writeFileSync(editedFile, edited);
            const run = await runReadable(['--merge-onto', yaml, editedFile, '--write'], dir);
            if (run.exitCode !== 0 && /renditionHoldsReview/.test(`${run.stdout}\n${run.stderr}`)) {
                const lost = `${run.stdout}\n${run.stderr}`.split('\n').filter((l) => /^LOST\s/.test(l)).map((l) => l.replace(/^LOST\s+/, '')).slice(0, 4);
                return { ok: false, error: `${path.basename(loaded.filePath).replace(/\.yaml$/, '.md')} holds review annotations its YAML lacks (${lost.join('; ')}): import its answers first. Nothing was written.`, files: [] };
            }
            if (run.exitCode !== 0) {
                const lines = `${run.stdout}\n${run.stderr}`.split('\n').filter((l) => /^(CONFLICT|REFUSED|REJECTED|STALE|ERROR)/.test(l) || /error|refus/i.test(l)).slice(0, 4);
                return { ok: false, error: `tomspecs did not merge the copy (exit ${run.exitCode})${lines.length ? `: ${lines.join(' ')}` : ''}. Nothing was written.`, files: [] };
            }
            const merged = fs.readFileSync(yaml, 'utf8');
            if (merged === loaded.text) { return { ok: false, error: 'tomspecs changed nothing: there is nothing to write.', files: [] }; }
            await store.writeText(loaded.filePath, merged, { baseRevision: loaded.revision, expectedRevision: revision });
            const files = [toWorkspacePath(deps.spec, loaded.filePath)];
            // The rendition beside it follows (the MD Browser shows it), as tomspecs rendered it.
            if (fs.existsSync(md)) {
                const record = loaded.filePath.replace(/\.yaml$/, '.md');
                const text = fs.readFileSync(md, 'utf8');
                if (fs.existsSync(record)) {
                    await store.writeText(record, text, { baseRevision: store.readText(record).revision });
                } else { writeAtomic(record, text); }
                files.push(toWorkspacePath(deps.spec, record));
            }
            return { ok: true, files };
        }, 'tom-readable-apply-');
    } catch (e) {
        return { ok: false, error: (e as Error).message, files: [] };
    }
}

/** A value's name in a report, as the runtime's merge report writes it. */
const labelOf = (ref: SpecStripValueRef): string => specStripMergeLabel(ref);
const excerpt = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, 100);

function writeAtomic(file: string, text: string): void {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
}
