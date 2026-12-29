/**
 * The TomSpecs document-set tools: a project's specification documents read
 * side by side (the Blueprint and the Phase 3 documents it is detailed in),
 * run by the bundled `tomspecs` (`:spec-sync-report` and the operations of
 * spec_sync_cli.dart in tom_specs_clitool, `--json`):
 *
 *   - tomAi_specSyncReport   — the document-set validation, plus each document's own findings (read-only)
 *   - tomAi_specBackfill     — the Phase 3 documents' values into the Blueprint, plain (writes the Blueprint)
 *   - tomAi_specPrefill      — a Phase 3 document started from the Blueprint (creates or fills it)
 *   - tomAi_specDeriveFields — the derived places of one document, as review marks or plain
 *   - tomAi_specRenameId     — a section id renamed in every document of the set
 *   - tomAi_specNormalize    — every value written in its canonical Markdown form, with the worklist of what is left
 *
 * The writes are staged (part-tools section 4): the command runs on the copies
 * (`--stage-folder` a scratch folder); each changed document's new stage —
 * YAML and rendition, through a temporary file and a rename — is written
 * complete before the document of record and its rendition move through the
 * store. The stage lies in the write's scratch folder in `ztmp/` and goes with
 * it: a step folder of the tom_specs process holds no copy of the documents
 * (`tom_specs.md` § The step folders). Only a caller that names `stageFolder`
 * gets the stage kept there, its rendition relinked to the documents of record.
 *
 * The documents are staged (spec-staging.ts): read through the document store
 * (an editor's buffer when open), copied into a scratch folder of `ztmp/`,
 * and the command runs on the copies; the copies' names are the files' names,
 * which are the names the command gives the documents. Each document's
 * revision is the one the copy was made from, so a write tool given it as
 * `expectedRevision` writes onto exactly what was reported.
 *
 * Which documents form the set: `files`, or `specRoot` — every
 * `*.tomspecs.yaml` / `*.docspecs.yaml` directly in its `documents/`
 * (tom_specs_model_rules.md §9.7: the documents of a set lie in one folder);
 * a spec root without one is read in the older layout, directly in its
 * `phase2_solution_blueprint/` and `phase3_detailed_specifications/`, never in
 * the step folders below them (older ones may hold copies of the same documents).
 */

import * as fs from 'fs';
import * as path from 'path';
import type { SharedToolDefinition } from './shared-tool-registry';
import { FIRST_LOOK, failure, json, liveDeps, resolveInput, toWorkspacePath, type SpecToolDeps } from './spec-tool-common';
import { renameCopyPaths, stage, withScratch, type Staged } from './spec-staging';
import { BinaryRunTimedOut, DartBinaryMissing, dartBinariesHelp, type BinaryRun } from '../services/dartBinariesStatus';
import { importWentThrough, readSpecCheckRun, readSpecJsonRun, runSpecChecks, runSpecSync, SPEC_CHECKS_TIMEOUT_MS, type SpecJsonRun, type SpecSyncCommand } from '../services/spec-checks';
import { SPEC_COMMANDS } from '../services/tomspecsCalls';
import { unifiedDiff } from '../utils/unifiedDiff';
import { SomEditability, validateDocument } from 'tom_som_typescript_runtime';
import { CHANGE_ITEMS_PARAM, ReleaseWriteRefusal, releaseCommandArgs, releaseFolderOf, releaseMarking, releaseMarksAnswer, type ReleaseMarking } from './spec-release-marks';

/** How a document-set command runs: `tomspecs :spec-<command> <args>`; replaceable in a test. */
export type SpecSyncRunner = (command: SpecSyncCommand, args: string[]) => Promise<BinaryRun>;

/** How a check runs before a write (`tomspecs :spec-import-answers`, the holder edit); replaceable in a test. */
export type SpecImportRunner = (args: string[]) => Promise<BinaryRun>;

export interface SpecSyncDeps extends SpecToolDeps {
    runSync?: SpecSyncRunner;
    runImport?: SpecImportRunner;
}

const runnerOf = (deps: SpecSyncDeps): SpecSyncRunner => deps.runSync ?? ((command, args) => runSpecSync(command, args));
const importRunnerOf = (deps: SpecSyncDeps): SpecImportRunner => deps.runImport ?? ((args) => runSpecChecks('import-answers', args));

/** The folder of a spec root that holds its documents of record. */
export const SPEC_DOCUMENTS_FOLDER = 'documents';
/** The phase folders of a spec root in the older layout, read when it has no `documents/`. */
export const SPEC_SET_FOLDERS = ['phase2_solution_blueprint', 'phase3_detailed_specifications'] as const;

/** The folders whose documents form the set of `root`: its `documents/`, else the older phase folders. */
export function specSetFolders(root: string): readonly string[] {
    return fs.existsSync(path.join(root, SPEC_DOCUMENTS_FOLDER)) ? [SPEC_DOCUMENTS_FOLDER] : SPEC_SET_FOLDERS;
}
const SET_FILE = /\.(tomspecs|docspecs)\.yaml$/;

/** A refusal before anything ran: answered like the command's own. */
class SyncInputError extends Error {
    constructor(readonly code: string, message: string, readonly extra: Record<string, unknown> = {}) { super(message); }
}

/** The set's files (absolute): `files` as given, or the documents directly in `specRoot`'s phase folders, in name order. */
export function setFiles(deps: SpecToolDeps, input: { files?: string[]; specRoot?: string }): string[] {
    const hasFiles = Array.isArray(input.files) && input.files.length > 0;
    if (hasFiles === !!input.specRoot) {
        throw new SyncInputError('usageError', 'Give exactly one of `files` (the documents) and `specRoot` (the spec root of the tom_specs process).');
    }
    if (hasFiles) { return input.files!.map((f) => resolveInput(deps, f)); }
    const root = resolveInput(deps, input.specRoot!);
    const found: string[] = [];
    const folders = specSetFolders(root);
    for (const folder of folders) {
        const dir = path.join(root, folder);
        if (!fs.existsSync(dir)) { continue; }
        // Directly in the phase folder only: older step folders below may hold copies of the same documents.
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            if (e.isFile() && SET_FILE.test(e.name)) { found.push(path.join(dir, e.name)); }
        }
    }
    found.sort((a, b) => a.localeCompare(b));
    if (!found.length) {
        throw new SyncInputError('usageError', `No *.tomspecs.yaml or *.docspecs.yaml directly in ${folders.join(' or ')} of ${toWorkspacePath(deps, root)}.`);
    }
    return found;
}

/** The set's documents staged: each copy named as its file (the name the command gives the document), in a folder of its own. */
function stageSet(deps: SpecToolDeps, dir: string, files: string[]): Array<Staged & { name: string }> {
    const names = new Set<string>();
    return files.map((abs, i) => {
        const name = path.basename(abs);
        if (names.has(name)) {
            throw new SyncInputError('usageError', `Two documents of the set have the file name ${name}: the command names documents by file name.`);
        }
        names.add(name);
        const staged = { ...stage(deps, dir, abs, path.join(String(i), name)), name };
        copyRecordSiblings(abs, path.dirname(staged.copy));
        copyRecordRendition(abs, staged.copy);
        return staged;
    });
}

/**
 * The rendition of record ([abs]'s `*.tomspecs.md`) copied beside its copy: tomspecs compares the rendition it is about
 * to overwrite with the YAML, and refuses (`renditionHoldsReview`) while it holds review annotations the YAML lacks — an
 * answer, a comment or a reply typed into it and not imported yet (tom_specs_clitool `rendition_guard.dart`).
 */
function copyRecordRendition(abs: string, copy: string): void {
    const md = renditionOf(abs);
    if (abs.endsWith('.yaml') && fs.existsSync(md) && fs.statSync(md).isFile()) { fs.copyFileSync(md, renditionOf(copy)); }
}

/**
 * The other documents beside the document of record ([abs]'s `*.tomspecs.yaml` siblings), copied read only into its
 * copy's folder: the command renders the rendition within the documents beside the file it writes, and the rendition
 * of record must link the record's set, not the scratch folder's (uamsau11).
 */
function copyRecordSiblings(abs: string, folder: string): void {
    const recordDir = path.dirname(abs);
    if (!fs.existsSync(recordDir)) { return; }
    for (const name of fs.readdirSync(recordDir)) {
        const from = path.join(recordDir, name);
        if (!name.endsWith('.tomspecs.yaml') || from === abs || fs.existsSync(path.join(folder, name))) { continue; }
        if (fs.statSync(from).isFile()) { fs.copyFileSync(from, path.join(folder, name)); }
    }
}

/**
 * [markdown], a rendition of record written into the step folder [folder], with every link to a set document
 * (`<name>.tomspecs.md#…`, a bare file name) that [folder] does not hold pointing at that document in [recordDir], so the
 * step folder's copy has no dead link (`tom_specs.md` § The step folders). [staging] names renditions being written into
 * [folder] by the same write, which it holds once the write is done. Fenced code is left as it is.
 */
export function relinkStepCopy(markdown: string, folder: string, recordDir: string, staging: ReadonlySet<string> = new Set()): string {
    const rel = path.relative(folder, recordDir).split(path.sep).join('/');
    if (rel === '') { return markdown; }
    let inFence = false;
    return markdown.split('\n').map((line) => {
        if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; return line; }
        if (inFence) { return line; }
        return line.replace(/\]\(([^()\s/#]+\.tomspecs\.md)(#[^()\s]*)?\)/g, (all, name: string, anchor?: string) =>
            staging.has(name) || fs.existsSync(path.join(folder, name)) ? all : `](${rel}/${name}${anchor ?? ''})`);
    }).join('\n');
}

/** The answer of a failed run, by its outcome. */
function runFailure(deps: SpecToolDeps, run: SpecJsonRun, staged: Array<Staged & { name: string }>): string {
    const command = SPEC_COMMANDS[run.command] ?? run.command;
    const error = renameCopyPaths(run.stderr.join('\n'), deps, staged) || `tomspecs ${command} exited ${run.exitCode}`;
    const base = { ok: false, outcome: run.outcome, exitCode: run.exitCode };
    switch (run.outcome) {
        case 'binaryOutdated':
            return json({ ...base, code: 'binaryOutdated', error: `The bundled tomspecs does not know ${command} (built before it existed): rebuild the extension's binaries (./compile_and_install.sh) and reload the window.`, ...dartBinariesHelp() });
        case 'refused': {
            const r = run.refused ?? {};
            const fileOf = new Map(staged.map((s) => [s.name, toWorkspacePath(deps, s.abs)]));
            const documents = Array.isArray(r.documents) ? (r.documents as unknown[]).map((d) => fileOf.get(String(d)) ?? String(d)) : [];
            return json({ ...base, code: 'setRefused', refusal: r.refusal, documents, ...(r.className ? { className: r.className } : {}), error });
        }
        case 'usageError':
            return json({ ...base, code: 'usageError', error });
        default:
            return json({ ...base, code: 'failed', error });
    }
}

/** A thrown failure: a missing binary, a run past its time limit, an input refusal, or the store's. */
function thrownFailure(e: unknown): string {
    if (e instanceof DartBinaryMissing) {
        return json({ ok: false, outcome: 'binaryMissing', code: 'binaryMissing', error: e.message, expected: e.expected, ...dartBinariesHelp() });
    }
    if (e instanceof BinaryRunTimedOut) {
        return json({ ok: false, outcome: 'timedOut', code: 'timedOut', error: e.message, timeoutMs: e.timeoutMs });
    }
    if (e instanceof SyncInputError) {
        return json({ ok: false, code: e.code, error: e.message, ...e.extra });
    }
    return failure(e);
}

/** `[[key, value], …]` (the command's ordered form) as an object. */
const pairsToObject = (v: unknown): Record<string, unknown> =>
    Array.isArray(v) ? Object.fromEntries((v as unknown[]).filter((e) => Array.isArray(e) && e.length === 2).map((e) => [String((e as unknown[])[0]), (e as unknown[])[1]])) : {};

// ---------------------------------------------------------------------------
// tomAi_specSyncReport
// ---------------------------------------------------------------------------

export interface SpecSyncReportInput {
    files?: string[];
    specRoot?: string;
    pairs?: string[];
    codes?: string[];
    resolutions?: string[];
    includeInfo?: boolean;
    limit?: number;
    offset?: number;
    output?: string;
}

/** One finding as the tool lists it. */
interface SyncFinding {
    code: string;
    pair: string;
    blueprint: Record<string, unknown>;
    detail: Record<string, unknown>;
    holder: string;
    resolution: string;
    message?: string;
    info: boolean;
}

export const SYNC_REPORT_DEFAULT_LIMIT = 200;

/**
 * The release document of a spec root that is a release folder: its one `*.prm.tomspecs.yaml`, read with the set by
 * the sync report so the release's own findings (`prmDelivery`, …) can appear; none for `files` or another spec root.
 */
export function releasePrmOfSpecRoot(deps: SpecToolDeps, input: { files?: string[]; specRoot?: string }): string[] {
    if (!input.specRoot || (Array.isArray(input.files) && input.files.length > 0)) { return []; }
    const root = resolveInput(deps, input.specRoot);
    if (!fs.existsSync(root)) { return []; }
    const prms = fs.readdirSync(root, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.prm.tomspecs.yaml'))
        .map((e) => path.join(root, e.name));
    return prms.length === 1 ? prms : [];
}

export function specSyncReportImpl(deps: SpecSyncDeps, input: SpecSyncReportInput): Promise<string> {
    return (async () => {
        try {
            const files = [...setFiles(deps, input), ...releasePrmOfSpecRoot(deps, input)];
            const outputAbs = input.output ? resolveInput(deps, input.output) : undefined;
            if (outputAbs && fs.existsSync(outputAbs) && deps.store.isDirty(outputAbs)) {
                throw new SyncInputError('dirtyInEditor', `${path.basename(outputAbs)} has unsaved changes in an editor. Save or revert it there first.`);
            }
            return await withScratch(deps, async (dir) => {
                const staged = stageSet(deps, dir, files);
                const pairs = (input.pairs ?? []).map((p) => p.trim()).filter(Boolean);
                const run = readSpecJsonRun('sync-report', await runnerOf(deps)('sync-report', [
                    ...staged.map((s) => s.copy), ...(pairs.length ? ['--pairs', pairs.join(',')] : []), '--json',
                ]));
                if (run.outcome !== 'clean' && run.outcome !== 'findings') { return runFailure(deps, run, staged); }
                const report = run.json ?? {};
                const documents = staged.map((s) => {
                    const peek = deps.store.peek(s.abs);
                    return {
                        name: s.name,
                        file: toWorkspacePath(deps, s.abs),
                        root: peek?.root.sectionId ?? peek?.root.type ?? null,
                        revision: s.revision,
                        modelVersion: peek?.stamp ?? null,
                        dirty: deps.store.isDirty(s.abs),
                    };
                });
                const all: SyncFinding[] = (Array.isArray(report.findings) ? report.findings as Array<Record<string, unknown>> : []).map((f) => ({
                    code: String(f.code), pair: String(f.pair ?? ''),
                    blueprint: (f.blueprint ?? {}) as Record<string, unknown>, detail: (f.detail ?? {}) as Record<string, unknown>,
                    holder: String(f.holder ?? ''), resolution: String(f.resolution ?? ''),
                    ...(typeof f.message === 'string' ? { message: f.message } : {}),
                    info: f.info === true,
                }));
                const documentFindings: Record<string, unknown> = {};
                for (const [name, list] of Object.entries(pairsToObject(report.documentFindings))) {
                    documentFindings[name] = Array.isArray(list) ? list : [];
                }
                const whole = {
                    clean: report.clean === true,
                    documents,
                    notStarted: Array.isArray(report.notStarted) ? report.notStarted : [],
                    notStartedPairs: Array.isArray(report.notStartedPairs) ? report.notStartedPairs : [],
                    countsByCode: pairsToObject(report.countsByCode),
                    countsByResolution: pairsToObject(report.countsByResolution),
                    findingCount: all.length,
                };
                // The listed findings: the filters, then the page; the counts above always cover the whole set.
                const codes = new Set(input.codes ?? []);
                const resolutions = new Set(input.resolutions ?? []);
                const includeInfo = input.includeInfo !== false;
                const matched = all.filter((f) => (!codes.size || codes.has(f.code)) && (!resolutions.size || resolutions.has(f.resolution)) && (includeInfo || !f.info));
                const limit = Math.max(1, Math.floor(input.limit ?? SYNC_REPORT_DEFAULT_LIMIT));
                const offset = Math.max(0, Math.floor(input.offset ?? 0));
                const page = matched.slice(offset, offset + limit);
                const truncated = offset + page.length < matched.length;
                let written: string | undefined;
                if (outputAbs) {
                    // The full report (every finding, no filter, no page): the gate's evidence.
                    const text = `${JSON.stringify({ ...whole, findings: all, documentFindings }, null, 2)}\n`;
                    if (fs.existsSync(outputAbs)) {
                        const { revision } = deps.store.readText(outputAbs);
                        await deps.store.writeText(outputAbs, text, { baseRevision: revision });
                    } else {
                        fs.mkdirSync(path.dirname(outputAbs), { recursive: true });
                        fs.writeFileSync(outputAbs, text);
                    }
                    written = toWorkspacePath(deps, outputAbs);
                }
                return json({
                    ok: true,
                    ...whole,
                    matchedCount: matched.length,
                    findings: page,
                    documentFindings,
                    truncated,
                    nextOffset: truncated ? offset + page.length : null,
                    ...(written ? { output: written } : {}),
                });
            }, 'tom-spec-sync-');
        } catch (e) {
            return thrownFailure(e);
        }
    })();
}

// ---------------------------------------------------------------------------
// The writes: backfill, prefill, deriveFields, renameId
// ---------------------------------------------------------------------------

/** A diff longer than this is cut (`diffTruncated`, `diffLinesLeftOut`). */
export const SYNC_DIFF_MAX_LINES = 2000;
/** The lists of a write answer (`changes`, `left`, `findings`, `unresolved`) hold at most this many by default. */
export const SYNC_WRITE_DEFAULT_LIMIT = 200;

/** A step folder of a phase folder: `01_Initial Version`, `03_01_04_Consistency Round`, `W2_05_Result`. */
const STEP_FOLDER = /^(W\d+_)?\d{2}(_\d{2})*_/;

/**
 * The current step folder of the phase folder `phaseDir`: the last of its step folders in process order (their
 * names sort so), or undefined when it has none. (The writes no longer stage there by default; kept for the callers
 * and checks that look for the step a phase is in.)
 */
export function currentStepFolder(phaseDir: string): string | undefined {
    if (!fs.existsSync(phaseDir)) { return undefined; }
    const steps = fs.readdirSync(phaseDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && STEP_FOLDER.test(e.name))
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b, 'en'));
    return steps.length ? path.join(phaseDir, steps[steps.length - 1]) : undefined;
}

/** `text` written to `file` through a temporary file and a rename. */
function writeAtomic(file: string, text: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
}

/** The rendition beside a YAML document: `<stem>.tomspecs.md` for `<stem>.tomspecs.yaml`. */
const renditionOf = (yamlFile: string): string => yamlFile.replace(/\.yaml$/, '.md');

/** The diffs of the changed documents, cut at {@link SYNC_DIFF_MAX_LINES} lines altogether. */
function cutDiff(diffs: string[]): { diff: string; diffTruncated?: true; diffLinesLeftOut?: number } {
    const lines = diffs.filter(Boolean).join('\n').split('\n');
    if (lines.length <= SYNC_DIFF_MAX_LINES) { return { diff: lines.join('\n') }; }
    return { diff: lines.slice(0, SYNC_DIFF_MAX_LINES).join('\n'), diffTruncated: true, diffLinesLeftOut: lines.length - SYNC_DIFF_MAX_LINES };
}

/** At most `limit` of `items`, with their count and whether some were left out. */
function page<T>(items: readonly T[], limit: number, name: string): Record<string, unknown> {
    return { [name]: items.slice(0, limit), [`${name}Count`]: items.length, ...(items.length > limit ? { [`${name}Truncated`]: true } : {}) };
}

/** One document a write changed: where, what it was, what it becomes. */
interface ChangedDocument {
    /** The document of record (absolute). */
    abs: string;
    /** Its text and revision when staged; null for a document the write creates (prefill). */
    before: { text: string; revision: string } | null;
    /** Its new YAML and rendition (the command's copies). */
    yaml: string;
    rendition: string | null;
}

/** A refusal found before or after the run, with its code. */
class SyncWriteRefusal extends Error {
    constructor(readonly code: string, message: string, readonly extra: Record<string, unknown> = {}) { super(message); }
}

/** The command's own refusals of a write (`{"refused": …}` on stdout) as the tool's codes. */
function writeRefusal(deps: SpecToolDeps, run: SpecJsonRun, staged: Array<Staged & { name: string }>, limit: number): string {
    const r = run.refused ?? {};
    const error = renameCopyPaths(run.stderr.join('\n'), deps, staged) || `the command refused (${JSON.stringify(r)})`;
    const fileOf = (v: unknown): string => {
        const s = String(v ?? '');
        const hit = staged.find((x) => x.copy === s || x.name === s || x.name === path.basename(s));
        return hit ? toWorkspacePath(deps, hit.abs) : s;
    };
    const base = { ok: false, outcome: 'refused', exitCode: run.exitCode, error };
    if (r.refusal !== undefined) {
        const documents = Array.isArray(r.documents) ? (r.documents as unknown[]).map(fileOf) : [];
        return json({ ...base, code: 'setRefused', refusal: r.refusal, documents, ...(r.className ? { className: r.className } : {}) });
    }
    const code = String(r.code ?? 'refused');
    switch (code) {
        case 'setHasMarks': {
            // The places holding marks or annotation blocks: counted per document, listed up to `limit`.
            const places = asList(r.places);
            return json({ ...base, code, placeCount: places.length, placeCountsByDocument: countBy(places, 'document'), places: places.slice(0, limit), ...(places.length > limit ? { placesTruncated: true } : {}) });
        }
        case 'noBlueprint':
            return json({ ...base, code: 'setRefused', refusal: 'noBlueprint', documents: staged.map((s) => toWorkspacePath(deps, s.abs)) });
        case 'rootMismatch':
            return json({ ...base, code, file: fileOf(r.file) });
        case 'rootTaken':
            return json({ ...base, code, document: r.document });
        case 'exists':
            return json({ ...base, code, documents: Array.isArray(r.documents) ? r.documents : [] });
        case 'fragments':
            return json({ ...base, code: 'readOnly', reason: 'assembled from fragments', files: Array.isArray(r.files) ? (r.files as unknown[]).map(fileOf) : [] });
        case 'notYaml':
            return json({ ...base, code: 'readOnly', reason: 'not a *.tomspecs.yaml document (Markdown is read, never written)', file: fileOf(r.file) });
        case 'notEditable':
            // The clitool's own check of a document's stamp (SOM §4.2, somWriteStamp): answered as the tool's check answers it.
            return json({ ...base, code: 'modelTooNew', file: fileOf(r.file), stamp: r.stamp ?? null });
        case 'unknownRoot':
            return json({ ...base, code: 'usageError' });
        case 'renditionHoldsReview': {
            // The rendition of record holds review annotations its YAML lacks: answered with the record's rendition and the losses.
            const record = fileOf(r.record);
            return json({ ...base, code, file: record.replace(/\.yaml$/, '.md'), record, losses: asList(r.losses), remedy: RENDITION_REMEDY });
        }
        default:
            return json({ ...base, code });
    }
}

/** What a caller does about `renditionHoldsReview`. */
const RENDITION_REMEDY = 'Import the rendition\'s answers and comments first (tomAi_specImportAnswers), or pass `force: true` to discard them.';

interface SyncWriteInput {
    /** Overwrite a rendition holding review annotations its YAML lacks (`--force`). */
    force?: boolean;
    files?: string[];
    specRoot?: string;
    expectedRevision?: string;
    expectedRevisions?: Record<string, string>;
    stageFolder?: string;
    dryRun?: boolean;
    limit?: number;
    /** In a release in work: the change items the write serves (default the run's `active-change-items`). */
    changeItems?: string[] | string;
    /** deriveFields: `false` asks for plain values, refused in a release in work. */
    marked?: boolean;
}

/** What one operation adds to the shared write. */
interface SyncWritePlan {
    command: SpecSyncCommand;
    /** The set's files (absolute). */
    files: string[];
    /** The command's own arguments, given the copies and the scratch folder. */
    args: (copies: Array<Staged & { name: string }>, scratch: string, marking: ReleaseMarking | null) => string[];
    /** The command stages itself (`--stage-folder`): backfill, prefill, deriveFields. */
    stages: boolean;
    /** A read document dirty in an editor refuses the write (backfill). */
    refuseDirtyReads: boolean;
    /** The file `expectedRevision` is checked against (the document written). */
    expectedFor?: string;
    /** prefill: the document it creates when it does not exist (absolute), and its copy's name. */
    create?: { abs: string; name: string };
    /** The answer from the command's JSON and what was written. */
    answer: (result: Record<string, unknown>, written: Array<{ file?: string; revision?: string; rendition?: string }>, limit: number) => Record<string, unknown>;
    /** The write is no edit (normalize): no release change marks, also in a release in work. */
    unmarked?: boolean;
    /**
     * A step on the copies before the command runs (the holder edit imports the edited rendition into the YAML
     * copy): it changes the copies only, so its result reaches the documents of record with the command's, in the
     * one write. A thrown SyncWriteRefusal stops the write before anything is written.
     */
    prepare?: (copies: Array<Staged & { name: string }>, scratch: string, marking: ReleaseMarking | null) => Promise<void>;
}

/** The validation counts of a YAML text before and after (the TypeScript runtime's validateDocument). */
function validationOf(deps: SpecToolDeps, dir: string, before: string | null, after: string, name: string): Record<string, unknown> | undefined {
    try {
        const load = (text: string, tag: string): Array<{ path: string; code: string }> => {
            const file = path.join(dir, 'validation', tag, name);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, text);
            return validateDocument(deps.service.model, deps.store.load(file).document).map((e) => ({ path: e.path, code: String(e.code) }));
        };
        const a = load(after, 'after');
        const b = before === null ? [] : load(before, 'before');
        const key = (e: { path: string; code: string }): string => `${e.path}|${e.code}`;
        const bk = new Set(b.map(key));
        const ak = new Set(a.map(key));
        return { introduced: a.filter((e) => !bk.has(key(e))).length, resolved: b.filter((e) => !ak.has(key(e))).length, total: a.length };
    } catch { return undefined; }
}

/**
 * The write every operation shares (part-tools section 4): the set staged in `ztmp/`; the revision, dirty and
 * model-version checks; the command run on the copies; the changed documents diffed; then — unless `dryRun` —
 * each changed document's new stage (YAML and rendition, through a temporary file and a rename) written complete,
 * and only then the document of record and its rendition through the store. The stage is the scratch folder's
 * (`record-stage/<n>/`, removed with it), or the caller's `stageFolder`, where it is kept.
 */
async function runSyncWrite(deps: SpecSyncDeps, input: SyncWriteInput, plan: SyncWritePlan): Promise<string> {
    const dryRun = input.dryRun === true;
    const limit = Math.max(1, Math.floor(input.limit ?? SYNC_WRITE_DEFAULT_LIMIT));
    return withScratch(deps, async (dir) => {
        const staged = stageSet(deps, dir, plan.files);
        // 1. Revisions: nothing runs on a document that moved since the caller read it.
        const expected: Array<[string, string]> = Object.entries(input.expectedRevisions ?? {}).map(([f, r]) => [resolveInput(deps, f), r]);
        if (input.expectedRevision !== undefined && plan.expectedFor) { expected.push([plan.expectedFor, input.expectedRevision]); }
        for (const [abs, revision] of expected) {
            const s = staged.find((x) => x.abs === abs);
            const current = s ? s.revision : (fs.existsSync(abs) ? deps.store.readText(abs).revision : undefined);
            if (current !== revision) {
                throw new SyncWriteRefusal('revisionConflict', `${toWorkspacePath(deps, abs)} is at revision ${current?.slice(0, 12) ?? '(none)'}, not the expected ${revision.slice(0, 12)}. Read it again.`, { file: toWorkspacePath(deps, abs), revision: current ?? null });
            }
        }
        // 2. Dirty documents: a backfill reads none that an editor is about to change.
        if (plan.refuseDirtyReads) {
            const dirty = staged.filter((s) => deps.store.isDirty(s.abs)).map((s) => toWorkspacePath(deps, s.abs));
            if (dirty.length) { throw new SyncWriteRefusal('dirtyInEditor', `Open with unsaved changes: ${dirty.join(', ')}. Save or revert them first.`, { files: dirty }); }
        }
        // 3. Model versions: a document stamped with a newer model is never read with an older one.
        for (const s of staged) {
            const peek = deps.store.peek(s.abs);
            if (peek && peek.editability !== SomEditability.editable && peek.editability !== SomEditability.readOnlyCrossMajor) {
                throw new SyncWriteRefusal('modelTooNew', `${toWorkspacePath(deps, s.abs)} is stamped ${peek.stamp}, which this model (${deps.service.modelVersion}) cannot read: ${peek.versionReason ?? ''}`.trim(), { file: toWorkspacePath(deps, s.abs), stamp: peek.stamp });
            }
        }
        // 4. In a release in work the command marks its changes with the change items (the set lies in one documents/).
        const inRelease = [plan.create?.abs, ...plan.files].find((f): f is string => !!f && !!releaseFolderOf(f));
        const marking = inRelease && !plan.unmarked ? releaseMarking(deps, inRelease, { changeItems: input.changeItems, marked: input.marked }) : null;
        // 5. Run on the copies (a document prefill creates is written into the scratch folder's `new/`).
        if (plan.prepare) { await plan.prepare(staged, dir, marking); }
        if (plan.create) { fs.mkdirSync(path.join(dir, 'new'), { recursive: true }); }
        const args = [...plan.args(staged, dir, marking), ...releaseCommandArgs(marking), ...(plan.stages ? ['--stage-folder', path.join(dir, 'stage')] : []), ...(input.force === true ? ['--force'] : []), '--json'];
        const run = readSpecJsonRun(plan.command, await runnerOf(deps)(plan.command, args));
        if (run.outcome === 'refused') { return writeRefusal(deps, run, staged, limit); }
        if (run.outcome !== 'clean' && run.outcome !== 'findings') { return runFailure(deps, run, staged); }
        const result = run.json ?? {};
        // 6. What changed: each copy against the text it was made from, and a document the write created.
        const changed: ChangedDocument[] = [];
        for (const s of staged) {
            const now = fs.readFileSync(s.copy, 'utf8');
            if (now === s.text) { continue; }
            const md = renditionOf(s.copy);
            changed.push({ abs: s.abs, before: { text: s.text, revision: s.revision }, yaml: now, rendition: fs.existsSync(md) ? fs.readFileSync(md, 'utf8') : null });
        }
        if (plan.create) {
            const copy = path.join(dir, 'new', plan.create.name);
            if (fs.existsSync(copy)) {
                const md = renditionOf(copy);
                changed.push({ abs: plan.create.abs, before: null, yaml: fs.readFileSync(copy, 'utf8'), rendition: fs.existsSync(md) ? fs.readFileSync(md, 'utf8') : null });
            }
        }
        for (const c of changed) {
            if (!c.abs.endsWith('.yaml')) { throw new SyncWriteRefusal('readOnly', `${toWorkspacePath(deps, c.abs)} is not a YAML document and is never written.`, { file: toWorkspacePath(deps, c.abs) }); }
        }
        const validation = changed.length === 1 ? validationOf(deps, dir, changed[0].before?.text ?? null, changed[0].yaml, path.basename(changed[0].abs)) : undefined;
        if (dryRun || changed.length === 0) {
            const answer = plan.answer(result, changed.map((c) => ({ file: toWorkspacePath(deps, c.abs), revision: c.before?.revision })), limit);
            const dirty = changed.filter((c) => deps.store.isDirty(c.abs)).map((c) => toWorkspacePath(deps, c.abs));
            return json({
                ok: true, written: false, dryRun,
                ...releaseMarksAnswer(marking),
                ...answer,
                ...(validation ? { validation } : {}),
                ...(changed.length ? cutDiff(changed.map((c) => unifiedDiff(c.before?.text ?? '', c.yaml, toWorkspacePath(deps, c.abs)))) : {}),
                ...(dirty.length ? { dirty } : {}),
            });
        }
        // 7. A written document dirty in an editor refuses the write; nothing is written then.
        const dirty = changed.filter((c) => deps.store.isDirty(c.abs)).map((c) => toWorkspacePath(deps, c.abs));
        if (dirty.length) { throw new SyncWriteRefusal('dirtyInEditor', `Open with unsaved changes: ${dirty.join(', ')}. Save or revert them first.`, { files: dirty }); }
        // 8. The stage folders, settled before anything is written: the caller's `stageFolder` (kept), else one per
        //    document in the scratch folder (removed with it) — never a step folder by default.
        const kept = input.stageFolder ? resolveInput(deps, input.stageFolder) : undefined;
        const stageOf = new Map<string, string>();
        changed.forEach((c, i) => { stageOf.set(c.abs, kept ?? path.join(dir, 'record-stage', String(i))); });
        // 9. The stage: the new document and its rendition, complete before the record moves.
        for (const c of changed) {
            const folder = stageOf.get(c.abs)!;
            writeAtomic(path.join(folder, path.basename(c.abs)), c.yaml);
        }
        // The renditions after every YAML is staged; a kept copy is relinked to the documents of record, so a
        // document the folder now holds keeps its bare link and every other points where it lies.
        for (const c of changed) {
            if (c.rendition === null) { continue; }
            const folder = stageOf.get(c.abs)!;
            const staging = new Set(changed.filter((x) => x.rendition !== null && stageOf.get(x.abs) === folder).map((x) => path.basename(renditionOf(x.abs))));
            writeAtomic(path.join(folder, path.basename(renditionOf(c.abs))), kept ? relinkStepCopy(c.rendition, folder, path.dirname(c.abs), staging) : c.rendition);
        }
        // 10. The documents of record and their renditions, through the store's checks.
        const written: Array<{ file?: string; revision?: string; rendition?: string }> = [];
        for (const c of changed) {
            let revision: string;
            if (c.before) {
                const expectedRevision = plan.expectedFor === c.abs ? input.expectedRevision : input.expectedRevisions?.[toWorkspacePath(deps, c.abs)];
                revision = (await deps.store.writeText(c.abs, c.yaml, { baseRevision: c.before.revision, expectedRevision })).revision;
            } else {
                if (fs.existsSync(c.abs)) {
                    throw new SyncWriteRefusal('exists', `${toWorkspacePath(deps, c.abs)} appeared while the document was staged; it is not overwritten.`, { file: toWorkspacePath(deps, c.abs), ...(kept ? { stageFolder: toWorkspacePath(deps, kept) } : {}) });
                }
                writeAtomic(c.abs, c.yaml);
                revision = deps.store.readText(c.abs).revision;
            }
            let rendition: string | undefined;
            if (c.rendition !== null) {
                const md = renditionOf(c.abs);
                if (fs.existsSync(md)) {
                    await deps.store.writeText(md, c.rendition, { baseRevision: deps.store.readText(md).revision });
                } else { writeAtomic(md, c.rendition); }
                rendition = toWorkspacePath(deps, md);
            }
            written.push({ file: toWorkspacePath(deps, c.abs), revision, ...(rendition ? { rendition } : {}) });
        }
        return json({
            ok: true, written: true, dryRun: false,
            ...plan.answer(result, written, limit),
            ...releaseMarksAnswer(marking),
            ...(validation ? { validation } : {}),
            // The folder the stage was kept in, only when the caller named one.
            ...(kept ? { stageFolders: [toWorkspacePath(deps, kept)] } : {}),
        });
    }, 'tom-spec-sync-');
}

/** A sync finding of the command's JSON as the report lists it. */
const listedFinding = (f: Record<string, unknown>): Record<string, unknown> => ({
    code: String(f.code), pair: String(f.pair ?? ''), blueprint: f.blueprint ?? {}, detail: f.detail ?? {},
    holder: String(f.holder ?? ''), resolution: String(f.resolution ?? ''), ...(typeof f.message === 'string' ? { message: f.message } : {}), info: f.info === true,
});
const asList = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v as Array<Record<string, unknown>> : []);
const countBy = (items: Array<Record<string, unknown>>, key: string): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const i of items) { const k = String(i[key]); out[k] = (out[k] ?? 0) + 1; }
    return out;
};

/** The Blueprint of a set: the document whose root is the solution blueprint. */
function blueprintOf(deps: SpecToolDeps, files: string[]): string | undefined {
    return files.find((f) => deps.store.peek(f)?.root.sectionId === 'SBP');
}

/** A write's thrown refusal or failure as its answer. */
function syncWriteFailure(e: unknown): string {
    if (e instanceof SyncWriteRefusal) { return json({ ok: false, code: e.code, error: e.message, ...e.extra }); }
    if (e instanceof ReleaseWriteRefusal) { return json({ ok: false, code: e.code, error: e.message, ...e.details }); }
    return thrownFailure(e);
}

// ----- tomAi_specBackfill ----------------------------------------------------

export interface SpecBackfillInput extends SyncWriteInput { pairs?: string[]; path?: string }

export function specBackfillImpl(deps: SpecSyncDeps, input: SpecBackfillInput): Promise<string> {
    return (async () => {
        try {
            const files = setFiles(deps, input);
            const blueprint = blueprintOf(deps, files);
            const pairs = (input.pairs ?? []).map((p) => p.trim()).filter(Boolean);
            return await runSyncWrite(deps, input, {
                command: 'backfill',
                files,
                stages: true,
                refuseDirtyReads: true,
                expectedFor: blueprint,
                args: (copies) => [...copies.map((c) => c.copy), ...(pairs.length ? ['--pairs', pairs.join(',')] : []), ...(input.path ? ['--path', input.path] : [])],
                answer: (r, written, limit) => {
                    const changes = asList(r.changes);
                    const left = asList(r.left).map((l) => ({ ...listedFinding((l.finding ?? {}) as Record<string, unknown>), reason: l.reason }));
                    return {
                        file: written[0]?.file ?? (blueprint ? toWorkspacePath(deps, blueprint) : null),
                        ...(written[0]?.revision ? { revision: written[0].revision } : {}),
                        ...(written[0]?.rendition ? { rendition: written[0].rendition } : {}),
                        changeCount: changes.length,
                        ...page(changes, limit, 'changes'),
                        ...page(left, limit, 'left'),
                        leftCountsByCode: countBy(left, 'code'),
                    };
                },
            });
        } catch (e) { return syncWriteFailure(e); }
    })();
}

// ----- tomAi_specPrefill -----------------------------------------------------

export interface SpecPrefillInput extends SyncWriteInput { root: string; target?: string; pairs?: string[] }

/** The default target of prefill under a spec root: `<project>.<abbreviation>.tomspecs.yaml`, the project from the Blueprint's file name. */
export function prefillTargetName(blueprintFile: string, rootSectionId: string): string {
    const project = path.basename(blueprintFile).replace(/\.sbp\.(tomspecs|docspecs)\.yaml$/, '').replace(/\.(tomspecs|docspecs)\.yaml$/, '');
    return `${project}.${rootSectionId.toLowerCase()}.tomspecs.yaml`;
}

export function specPrefillImpl(deps: SpecSyncDeps, input: SpecPrefillInput): Promise<string> {
    return (async () => {
        try {
            const root = deps.service.model.roots.find((r) => r.type === input.root || r.sectionId === input.root);
            if (!root) { throw new SyncInputError('usageError', `root ${input.root} names no root of the model.`); }
            const files = setFiles(deps, input);
            let target: string;
            if (input.target) {
                target = resolveInput(deps, input.target);
            } else if (input.specRoot) {
                const blueprint = blueprintOf(deps, files);
                if (!blueprint) { throw new SyncInputError('setRefused', 'The set has no Blueprint to name the target after.', { refusal: 'noBlueprint' }); }
                // Beside the set's other documents: documents/, or the older layout's Phase 3 folder.
                const specRoot = resolveInput(deps, input.specRoot);
                const folder = specSetFolders(specRoot)[0] === SPEC_DOCUMENTS_FOLDER ? SPEC_DOCUMENTS_FOLDER : 'phase3_detailed_specifications';
                target = path.join(specRoot, folder, prefillTargetName(blueprint, root.sectionId ?? root.type));
            } else {
                throw new SyncInputError('usageError', '`target` is required with `files` (the default is named under `specRoot`).');
            }
            if (!target.endsWith('.tomspecs.yaml')) { throw new SyncInputError('usageError', '`target` names a *.tomspecs.yaml file.'); }
            const exists = fs.existsSync(target);
            if (exists && deps.store.peek(target)?.root.type !== root.type) {
                throw new SyncInputError('rootMismatch', `${toWorkspacePath(deps, target)} is no document of ${root.type}.`, { file: toWorkspacePath(deps, target) });
            }
            const set = exists && !files.includes(target) ? [...files, target] : files;
            const pairs = (input.pairs ?? []).map((p) => p.trim()).filter(Boolean);
            return await runSyncWrite(deps, input, {
                command: 'prefill',
                files: set,
                stages: true,
                refuseDirtyReads: false,
                expectedFor: exists ? target : undefined,
                ...(exists ? {} : { create: { abs: target, name: path.basename(target) } }),
                args: (copies, scratch) => [
                    ...copies.map((c) => c.copy),
                    '--root', root.type,
                    '--target', exists ? copies.find((c) => c.abs === target)!.copy : path.join(scratch, 'new', path.basename(target)),
                    ...(pairs.length ? ['--pairs', pairs.join(',')] : []),
                ],
                answer: (r, written, limit) => {
                    const derived = (r.derived ?? {}) as Record<string, unknown>;
                    const findings = [...asList(r.findings), ...asList(derived.unresolved)];
                    return {
                        created: !exists && written.length > 0,
                        file: toWorkspacePath(deps, target),
                        ...(written[0]?.revision ? { revision: written[0].revision } : {}),
                        ...(written[0]?.rendition ? { rendition: written[0].rendition } : {}),
                        filledPairs: Array.isArray(r.filledPairs) ? r.filledPairs : [],
                        skippedPairs: Array.isArray(r.skippedPairs) ? r.skippedPairs : [],
                        derivedChangeCount: asList(derived.changes).length,
                        findingCount: findings.length,
                        ...page(findings, limit, 'findings'),
                    };
                },
            });
        } catch (e) { return syncWriteFailure(e); }
    })();
}

// ----- tomAi_specDeriveFields -------------------------------------------------

export interface SpecDeriveFieldsInput { file: string; marked?: boolean; author?: string; at?: string; expectedRevision?: string; stageFolder?: string; dryRun?: boolean; limit?: number; changeItems?: string[] | string; force?: boolean }

export function specDeriveFieldsImpl(deps: SpecSyncDeps, input: SpecDeriveFieldsInput): Promise<string> {
    return (async () => {
        try {
            const file = resolveInput(deps, input.file);
            const marked = input.marked !== false;
            // An operation's marks are the agent's work: signed agent_<role> unless the call names an author.
            const author = typeof input.author === 'string' ? input.author.trim() : (deps.agentAuthor?.() ?? '');
            return await runSyncWrite(deps, { files: [file], expectedRevision: input.expectedRevision, stageFolder: input.stageFolder, dryRun: input.dryRun, limit: input.limit, changeItems: input.changeItems, marked: input.marked, force: input.force }, {
                command: 'derive-fields',
                files: [file],
                stages: true,
                refuseDirtyReads: false,
                expectedFor: file,
                args: (copies) => [copies[0].copy, ...(marked ? [] : ['--unmarked']), ...(marked && author ? ['--author', author] : []), ...(marked && input.at ? ['--at', input.at] : [])],
                answer: (r, written, limit) => {
                    const changes = asList(r.changes);
                    return {
                        file: toWorkspacePath(deps, file),
                        marked,
                        ...(marked && author ? { author } : {}),
                        ...(written[0]?.revision ? { revision: written[0].revision } : {}),
                        ...(written[0]?.rendition ? { rendition: written[0].rendition } : {}),
                        changeCount: changes.length,
                        ...page(changes, limit, 'changes'),
                        ...page(asList(r.unresolved), limit, 'unresolved'),
                    };
                },
            });
        } catch (e) { return syncWriteFailure(e); }
    })();
}

// ----- tomAi_specNormalize ----------------------------------------------------

export interface SpecNormalizeInput { files: string[]; dryRun?: boolean; worklist?: string; expectedRevisions?: Record<string, string>; limit?: number; force?: boolean }

/** The worklist file the command writes into the scratch folder. */
const NORMALIZE_WORKLIST = 'worklist.md';

/**
 * Every value of the documents in its canonical Markdown form (`tomspecs :spec-normalize`, SOM §11.3): run on the
 * copies through the staged write, without change marks (a normalization is no edit, also in a release in work),
 * refused when a document is dirty in an editor. Answers per document what changed (per case, counts and places)
 * and what the normalizer leaves (the worklist, also as Markdown; written to `worklist` unless `dryRun`).
 */
export function specNormalizeImpl(deps: SpecSyncDeps, input: SpecNormalizeInput): Promise<string> {
    return (async () => {
        try {
            if (!Array.isArray(input.files) || input.files.length === 0) { throw new SyncInputError('usageError', '`files` names the documents to normalize.'); }
            const files = input.files.map((f) => resolveInput(deps, f));
            const worklistAbs = input.worklist ? resolveInput(deps, input.worklist) : undefined;
            if (worklistAbs && !worklistAbs.endsWith('.md')) { throw new SyncInputError('usageError', '`worklist` names a Markdown file (`*.md`).'); }
            if (worklistAbs && fs.existsSync(worklistAbs) && deps.store.isDirty(worklistAbs)) {
                throw new SyncInputError('dirtyInEditor', `${toWorkspacePath(deps, worklistAbs)} has unsaved changes in an editor. Save or revert it there first.`, { files: [toWorkspacePath(deps, worklistAbs)] });
            }
            let scratch = '';
            let copies: Array<Staged & { name: string }> = [];
            return await runSyncWrite(deps, { files, expectedRevisions: input.expectedRevisions, dryRun: input.dryRun, limit: input.limit, force: input.force }, {
                command: 'normalize',
                files,
                stages: true,
                refuseDirtyReads: true,
                unmarked: true,
                args: (staged, dir) => {
                    scratch = dir;
                    copies = staged;
                    return [...staged.map((c) => c.copy), '--worklist', path.join(dir, NORMALIZE_WORKLIST)];
                },
                answer: (r, written, limit) => {
                    const fileOf = (v: unknown): string => {
                        const hit = copies.find((c) => c.copy === String(v) || c.name === path.basename(String(v)));
                        return hit ? toWorkspacePath(deps, hit.abs) : String(v);
                    };
                    const revisionOf = new Map(written.map((w) => [w.file, w]));
                    const counts: Record<string, number> = {};
                    const documents = asList(r.documents).map((d) => {
                        const file = fileOf(d.file);
                        const own = pairsToObjectOrSelf(d.counts);
                        for (const [k, n] of Object.entries(own)) { counts[k] = (counts[k] ?? 0) + Number(n ?? 0); }
                        const w = revisionOf.get(file);
                        const refused = d.refused && typeof d.refused === 'object' ? d.refused as Record<string, unknown> : undefined;
                        return {
                            file,
                            ...(refused ? { written: false, refused: { code: String(refused.code ?? 'refused'), file: file.replace(/\.yaml$/, '.md'), losses: asList(refused.losses), remedy: RENDITION_REMEDY } } : {}),
                            ...(w?.revision ? { revision: w.revision } : {}),
                            ...(w?.rendition ? { rendition: w.rendition } : {}),
                            counts: own,
                            ...page(asList(d.changes), limit, 'changes'),
                            ...page(asList(d.provenance), limit, 'provenance'),
                            ...page(asList(d.worklist).map((x) => ({ ...x })), limit, 'worklist'),
                        };
                    });
                    const mdFile = path.join(scratch, NORMALIZE_WORKLIST);
                    let markdown = fs.existsSync(mdFile) ? fs.readFileSync(mdFile, 'utf8') : '';
                    for (const c of copies) { markdown = markdown.split(c.copy).join(toWorkspacePath(deps, c.abs)); }
                    let worklistFile: string | undefined;
                    if (worklistAbs && input.dryRun !== true && markdown) {
                        writeAtomic(worklistAbs, markdown);
                        worklistFile = toWorkspacePath(deps, worklistAbs);
                    }
                    const refusedDocuments = documents.filter((d) => 'refused' in d).map((d) => d.file);
                    return {
                        documents,
                        ...(refusedDocuments.length ? { refusedDocuments } : {}),
                        changeCount: asList(r.documents).reduce((n, d) => n + asList(d.changes).length, 0),
                        counts,
                        worklistCount: asList(r.documents).reduce((n, d) => n + asList(d.worklist).length, 0),
                        worklistMarkdown: markdown,
                        ...(worklistFile ? { worklistFile } : {}),
                    };
                },
            });
        } catch (e) { return syncWriteFailure(e); }
    })();
}

/** An object as it is, or the command's ordered pairs as one. */
const pairsToObjectOrSelf = (v: unknown): Record<string, unknown> =>
    (Array.isArray(v) ? pairsToObject(v) : (v && typeof v === 'object' ? v as Record<string, unknown> : {}));

// ----- Edit with the holder (the MD Browser's section copies) ------------------

export interface SpecEditWithHolderInput {
    /** The YAML document of record (`*.tomspecs.yaml`). */
    file: string;
    /** Its rendition as edited in the MD Browser (the holder's section changed), not written anywhere yet. */
    editedRendition: string;
    /**
     * The holder's section — a document path or the anchor of its heading in the rendition: only its edits are imported
     * (form fields, list items, headlines), an edit anywhere else is refused. Without it, the narrative values of the whole
     * rendition are imported.
     */
    section?: string;
    expectedRevision?: string;
    stageFolder?: string;
    dryRun?: boolean;
    /** Overwrite a rendition of record holding review annotations its YAML lacks. */
    force?: boolean;
}

/**
 * A section copy (`@SameAs`) is edited with its holder (sauvoc2, section_automation part-navigation): the
 * rendition with the holder's section edited is imported into a copy of the YAML (`tomspecs
 * :spec-import-answers --allow-other-edits`), then `:spec-derive-fields` refreshes the copies from their
 * holders; the document of record and its rendition are written once, through the staged write
 * (DP-part-tools-1) — nothing in between is shown. A value the import cannot take is refused
 * (`importRefused`, its REFUSED / REJECTED lines) and nothing is written. The derived values are plain
 * (`--unmarked`): the holder's edit is the change, the copy follows it.
 */
export function specEditWithHolderImpl(deps: SpecSyncDeps, input: SpecEditWithHolderInput): Promise<string> {
    return (async () => {
        try {
            const file = resolveInput(deps, input.file);
            if (!/\.tomspecs\.yaml$/.test(file)) {
                throw new SyncWriteRefusal('readOnly', `${toWorkspacePath(deps, file)} is not a *.tomspecs.yaml document: a holder is edited in the YAML document of record beside its rendition.`, { file: toWorkspacePath(deps, file) });
            }
            return await runSyncWrite(deps, { files: [file], expectedRevision: input.expectedRevision, stageFolder: input.stageFolder, dryRun: input.dryRun, force: input.force }, {
                command: 'derive-fields',
                files: [file],
                stages: true,
                refuseDirtyReads: false,
                expectedFor: file,
                prepare: async (copies, _scratch, marking) => {
                    const yaml = copies[0].copy;
                    const edited = renditionOf(yaml);
                    fs.writeFileSync(edited, input.editedRendition);
                    const scope = input.section?.trim() ? ['--section', input.section.trim()] : ['--allow-other-edits'];
                    // In a release in work the holder's edit is a release change mark (release_cycles 05a_rcy3b).
                    const report = readSpecCheckRun('import-answers', await importRunnerOf(deps)([...scope, ...releaseCommandArgs(marking), yaml, edited]));
                    if (!importWentThrough(report)) {
                        const lines = [...report.findings.map((f) => `${f.kind} ${f.text}`.trim()), ...report.stderr.filter((l) => l.trim())];
                        throw new SyncWriteRefusal('importRefused',
                            `The edit of the holder could not be imported into ${toWorkspacePath(deps, file)}${lines.length ? `: ${lines.join('; ')}` : ''}. Nothing was written.`,
                            { findings: report.findings });
                    }
                },
                // The copies follow the holder: plain outside a release; in a release in work release change marks.
                args: (copies, _scratch, marking) => [copies[0].copy, ...(marking ? [] : ['--unmarked'])],
                answer: (r, written, limit) => {
                    const changes = asList(r.changes);
                    return {
                        file: toWorkspacePath(deps, file),
                        ...(written[0]?.revision ? { revision: written[0].revision } : {}),
                        ...(written[0]?.rendition ? { rendition: written[0].rendition } : {}),
                        derivedChangeCount: changes.length,
                        ...page(changes, limit, 'changes'),
                        ...page(asList(r.unresolved), limit, 'unresolved'),
                    };
                },
            });
        } catch (e) { return syncWriteFailure(e); }
    })();
}

// ----- tomAi_specRenameId -----------------------------------------------------

export interface SpecRenameIdInput extends SyncWriteInput { from: string; to: string }

export function specRenameIdImpl(deps: SpecSyncDeps, input: SpecRenameIdInput): Promise<string> {
    return (async () => {
        try {
            if (!input.from?.trim() || !input.to?.trim()) { throw new SyncInputError('usageError', '`from` and `to` are required.'); }
            const files = setFiles(deps, input);
            return await runSyncWrite(deps, input, {
                command: 'rename-id',
                files,
                stages: false,
                refuseDirtyReads: false,
                args: (copies) => [...copies.map((c) => c.copy), '--from', input.from.trim(), '--to', input.to.trim()],
                answer: (r, written, limit) => {
                    const changes = asList(r.changes);
                    return { changeCount: changes.length, ...page(changes, limit, 'changes'), files: written };
                },
            });
        } catch (e) { return syncWriteFailure(e); }
    })();
}

// ---------------------------------------------------------------------------
// The tool definitions
// ---------------------------------------------------------------------------

const SET_PARAMS = {
    files: {
        type: 'array',
        items: { type: 'string' },
        description: 'The documents of the set, workspace-relative or absolute: `*.tomspecs.yaml` or SOM Markdown; files of one root are fragments, assembled. Or pass `specRoot`.',
    },
    specRoot: {
        type: 'string',
        description: 'The spec root of the tom_specs process (e.g. `tom_uam/tom_specs`): the set is every `*.tomspecs.yaml` / `*.docspecs.yaml` directly in its `documents/` (in the older layout, directly in `phase2_solution_blueprint/` and `phase3_detailed_specifications/`, never in their step folders). Or pass `files`.',
    },
    pairs: {
        type: 'array',
        items: { type: 'string' },
        description: 'Only these pairs: the section ids of the `@DetailedIn` classes (`FR`, …), as the report names them.',
    },
};
const TAGS = ['tomspecs', 'spec-sync', 'tom-ai-chat'];
const SET_REFUSALS =
    ' Refusals: `binaryMissing`, `binaryOutdated` (rebuild, reload), `setRefused` (`refusal`, `documents`), `usageError`, `timedOut` (past '
    + `${Math.round(SPEC_CHECKS_TIMEOUT_MS / 60_000)} min).`
    + ' Runs the bundled tomspecs on copies of the documents; details: tomAi_describeTool.';

export const SPEC_SYNC_REPORT_TOOL: SharedToolDefinition<SpecSyncReportInput> = {
    name: 'tomAi_specSyncReport',
    displayName: 'TomSpecs: Sync Report',
    description:
        'The document-set validation (tomspecs :spec-sync-report): the Blueprint against the Phase 3 documents it is detailed in, pair by pair, plus each document\'s own findings (`crossProseReferenceDangling`: a section id a text names, resolved in no document). Read-only. The set: `files` or `specRoot` (with a release folder\'s `*.prm.tomspecs.yaml`); `pairs` narrows it. Answers `{ok, clean, documents: [{name, file, root, revision, modelVersion, dirty}], notStarted, countsByCode, countsByResolution, findingCount, findings: [{code, pair, blueprint, detail, holder, resolution, info}], documentFindings, truncated, nextOffset}`; `codes` / `resolutions` / `includeInfo` filter the listed findings, `limit` (200) / `offset` page them, the counts cover the whole set. `revision` is the write tools\' `expectedRevision`; `output` writes the full report JSON.'
        + SET_REFUSALS + FIRST_LOOK,
    tags: TAGS,
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            ...SET_PARAMS,
            codes: { type: 'array', items: { type: 'string' }, description: 'List only findings of these codes (the counts cover every code).' },
            resolutions: { type: 'array', items: { type: 'string' }, description: 'List only findings of these resolutions, e.g. `agent`, `backfill`.' },
            includeInfo: { type: 'boolean', description: 'List the `info` entries too (flagged `info: true`). Default true.' },
            limit: { type: 'number', description: `Most findings to list. Default ${SYNC_REPORT_DEFAULT_LIMIT}.` },
            offset: { type: 'number', description: 'Index of the first listed finding (paging); the previous answer\'s `nextOffset`. Default 0.' },
            output: { type: 'string', description: 'A workspace file to write the full report JSON to (every finding, unfiltered); refused when it is dirty in an editor.' },
        },
    },
    execute: async (input) => specSyncReportImpl(liveDeps(), input),
};

const WRITE_PARAMS = {
    changeItems: CHANGE_ITEMS_PARAM,
    expectedRevision: { type: 'string', description: 'The written document\'s `revision` (tomAi_specSyncReport\'s `documents[].revision`); refused when it moved since.' },
    stageFolder: { type: 'string', description: 'A folder to keep a copy of the new stage in (YAML and its rendition, relinked to the documents of record), written before the document of record. Default: none — the stage is made in a scratch folder and removed; a step folder holds no copy of the documents.' },
    dryRun: { type: 'boolean', description: 'Answer the changes and the diff (cut at 2,000 lines), write nothing. Default false.' },
    limit: { type: 'number', description: `Most entries per list (changes, left, findings, unresolved); their counts are always complete. Default ${SYNC_WRITE_DEFAULT_LIMIT}.` },
    force: { type: 'boolean', description: 'Overwrite a rendition that holds answers, comments or replies its YAML lacks (they are lost). Default false: such a write is refused (`renditionHoldsReview`).' },
};
/** The rendition guard, in every writing tool's description. */
const RENDITION_GUARD =
    ' A document whose rendition holds review annotations its YAML lacks (an answer, a comment, a reply not imported yet) is not written:'
    + ' `renditionHoldsReview` with the `losses` (kind, id, section); import them first (tomAi_specImportAnswers) or pass `force: true`.';
const EXPECTED_REVISIONS = { type: 'object', additionalProperties: { type: 'string' }, description: '`{file: revision}` of the documents it reads; one that moved since is refused (`revisionConflict`).' };
const STAGED =
    ' Staged in `ztmp/` (a copy kept only in `stageFolder`), written through the store; `dryRun` answers the diff.'
    + ' Refused: `dirtyInEditor`, `revisionConflict`, `readOnly`, `modelTooNew`, `verification`.'
    + ' In a release in work: change marks naming `changeItems` (llm_tools.md § 4.23d).' + RENDITION_GUARD;

export const SPEC_BACKFILL_TOOL: SharedToolDefinition<SpecBackfillInput> = {
    name: 'tomAi_specBackfill',
    displayName: 'TomSpecs: Backfill',
    description:
        'Carry the Phase 3 documents\' values into the Blueprint as plain values (tomspecs :spec-backfill): no marks, no author. Writes the Blueprint only. A set still holding marks or comment / question blocks is refused (`setHasMarks`, the places counted per document); a read document dirty in an editor too (`dirtyInEditor`). `path` keeps the findings at or below a Blueprint path. Answers `{ok, written, file, revision, changeCount, changes: [{kind, pair, path, field, old, new}], left: [findings with reason], leftCountsByCode, validation, rendition, diff}`.'
        + STAGED + SET_REFUSALS + FIRST_LOOK,
    tags: TAGS,
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        properties: {
            ...SET_PARAMS,
            path: { type: 'string', description: 'Only the findings at or below this Blueprint path, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`.' },
            expectedRevisions: EXPECTED_REVISIONS,
            ...WRITE_PARAMS,
        },
    },
    execute: async (input) => specBackfillImpl(liveDeps(), input),
};

export const SPEC_PREFILL_TOOL: SharedToolDefinition<SpecPrefillInput> = {
    name: 'tomAi_specPrefill',
    displayName: 'TomSpecs: Prefill',
    description:
        'Start a Phase 3 document from the Blueprint (tomspecs :spec-prefill): every pair it holds nothing of yet filled once, then its derived places; a filled pair is skipped, so a second run writes nothing. `root` (`RSP`, or the type); `target` — default under `specRoot`: `documents/<project>.<abbreviation>.tomspecs.yaml` (the project from the Blueprint\'s file name); required with `files`. An existing target of another root: `rootMismatch`; a new one appearing meanwhile: `exists`. Answers `{ok, created, written, file, revision, filledPairs, skippedPairs, findingCount, findings}`: the work left.'
        + STAGED + SET_REFUSALS + FIRST_LOOK,
    tags: TAGS,
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        properties: {
            ...SET_PARAMS,
            root: { type: 'string', description: 'The Phase 3 root to fill: its section id (`RSP`) or type.' },
            target: { type: 'string', description: 'The document\'s file (`*.tomspecs.yaml`), created when missing. Default under `specRoot` (see the description).' },
            ...WRITE_PARAMS,
            expectedRevision: { type: 'string', description: 'When the target exists: its `revision`; refused when it moved since.' },
        },
        required: ['root'],
    },
    execute: async (input) => specPrefillImpl(liveDeps(), input),
};

export const SPEC_DERIVE_FIELDS_TOOL: SharedToolDefinition<SpecDeriveFieldsInput> = {
    name: 'tomAi_specDeriveFields',
    displayName: 'TomSpecs: Derive Fields',
    description:
        'Derive the derived places of one document (tomspecs :spec-derive-fields): inverses, extracted links, derived values, summaries, counts. `marked` (default true) writes them as review marks signed `author` (default `agent_<role>`, the role you work in) at `at`; `marked: false` writes plain values (a new document). `dryRun: true` with `changeCount: 0` is the closing check "nothing left to derive". Answers `{ok, written, file, revision, changeCount, changes: [{step, kind, path, field, old, new}], unresolved: [{path, code}], validation, rendition, diff}`.'
        + STAGED + SET_REFUSALS + FIRST_LOOK,
    tags: TAGS,
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        properties: {
            file: { type: 'string', description: 'The document (`*.tomspecs.yaml`), workspace-relative or absolute.' },
            marked: { type: 'boolean', description: 'Write review marks (default true) or plain values (false).' },
            author: { type: 'string', description: 'The review member the marks are attributed to. Default `agent_<role>`; "" signs none.' },
            at: { type: 'string', description: 'The change time the marks record, `2026-11-07T14:05+01:00`. Default now.' },
            ...WRITE_PARAMS,
        },
        required: ['file'],
    },
    execute: async (input) => specDeriveFieldsImpl(liveDeps(), input),
};

export const SPEC_NORMALIZE_TOOL: SharedToolDefinition<SpecNormalizeInput> = {
    name: 'tomAi_specNormalize',
    displayName: 'TomSpecs: Normalize',
    description:
        'Write every value of the documents in its canonical Markdown form (tomspecs :spec-normalize, SOM §11.3; the one-time pass): the review flag `___check here___` as its comment mark, tables, emphasis, references, lead-ins, placeholders, URLs, spacing. No change marks: a normalization is no edit, also in a release in work. Answers `{ok, written, documents: [{file, revision, counts, changes: [{path, field, cases, before, after}], provenance, worklist: [{kind, path, field, line, text}]}], changeCount, counts, worklistCount, worklistMarkdown, worklistFile, diff}`: the worklist is what the normalizer leaves for you (boldLine, codeSpanSpaces, html, underscoreRun), written to `worklist` unless `dryRun`.'
        + ' Staged in `ztmp/`, written through the store; `dryRun` answers the diff and writes nothing. Refused: `dirtyInEditor` (a document or the worklist), `revisionConflict`, `readOnly`, `modelTooNew`.'
        + ' A document whose rendition holds review annotations its YAML lacks is left as it is and named in `refusedDocuments` (its entry `refused: {code: renditionHoldsReview, losses}`); the others are written. `force: true` overwrites it.'
        + SET_REFUSALS + FIRST_LOOK,
    tags: TAGS,
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        properties: {
            files: { type: 'array', items: { type: 'string' }, description: 'The documents (`*.tomspecs.yaml`), workspace-relative or absolute.' },
            dryRun: { type: 'boolean', description: 'Answer the changes, the worklist and the diff, write nothing (not the worklist either). Default false.' },
            worklist: { type: 'string', description: 'A Markdown file to write the worklist to (what the normalizer leaves).' },
            expectedRevisions: EXPECTED_REVISIONS,
            limit: WRITE_PARAMS.limit,
            force: WRITE_PARAMS.force,
        },
        required: ['files'],
    },
    execute: async (input) => specNormalizeImpl(liveDeps(), input),
};

export const SPEC_RENAME_ID_TOOL: SharedToolDefinition<SpecRenameIdInput> = {
    name: 'tomAi_specRenameId',
    displayName: 'TomSpecs: Rename Id',
    description:
        'Rename a section id in every document of the set at once (tomspecs :spec-rename-id): the item\'s own id and every link naming it. Refused when `to` exists already (`exists`, the documents named). Answers `{ok, written, changeCount, changes: [{document, kind, path, field, old, new}], files: [{file, revision, rendition}], diff}`.'
        + STAGED + SET_REFUSALS + FIRST_LOOK,
    tags: TAGS,
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        properties: {
            ...SET_PARAMS,
            from: { type: 'string', description: 'The section id to rename.' },
            to: { type: 'string', description: 'Its new id.' },
            expectedRevisions: EXPECTED_REVISIONS,
            ...WRITE_PARAMS,
        },
        required: ['from', 'to'],
    },
    execute: async (input) => specRenameIdImpl(liveDeps(), input),
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const SPEC_SYNC_TOOLS: SharedToolDefinition<any>[] = [
    SPEC_SYNC_REPORT_TOOL,
    SPEC_BACKFILL_TOOL,
    SPEC_PREFILL_TOOL,
    SPEC_DERIVE_FIELDS_TOOL,
    SPEC_RENAME_ID_TOOL,
    SPEC_NORMALIZE_TOOL,
];
