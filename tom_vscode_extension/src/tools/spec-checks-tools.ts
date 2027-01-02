/**
 * The TomSpecs process checks as tools — tom_specs_clitool's checks, run as
 * `tomspecs :spec-<check>` (bundled per platform, src/services/spec-checks.ts), one tool per check:
 *
 *   - tomAi_specImportAnswers        — the answers typed into the rendition, into the YAML (writes)
 *   - tomAi_specRequiredFields       — required form fields filled, int / bool / enum values typed, one ISO/IEC 25010 cross-map entry per characteristic
 *   - tomAi_specQuestionRegister     — a question index against the document's question blocks (`write` rewrites its counts)
 *   - tomAi_specFeatureRegister      — every functional requirement linked by exactly one feature
 *   - tomAi_specBlueprintCoverage    — the Blueprint's upper-level lists against its lower levels
 *   - tomAi_specProjectIdeaCoverage  — the requirements' coverage of the Project Idea
 *   - tomAi_specAuthorizationCheck   — operations, role matrix, screens and use cases agree
 *   - tomAi_specCoverage             — how much of the model the document fills
 *   - tomAi_specFillFrem             — every functional requirement's FREM from the document's git history (writes)
 *   - tomAi_specStatus               — a spec root's status matrix: every document's stage and the gates of each phase
 *
 * `:spec-render` and `:spec-accept-marks` have none: tomAi_specValidate and
 * tomAi_specDecideMarks (`all: "accept"`) do the same.
 *
 * `fill-frem` reads the document's git history, so it runs on the file of record, not on a copy: the store's checks
 * (dirty in an editor, `expectedRevision`) are made before it runs, and the command itself writes the document (staged:
 * a sibling file, read back, renamed over it) and its rendition in the same run.
 *
 * The two other writes go through the document store like every spec write: the
 * check runs on copies of the files in a temporary folder of the workspace's
 * `ztmp/` (removed afterwards: a tool writes nowhere outside the workspace),
 * and what it changed
 * is written with the store's checks (a file dirty in an editor, a revision
 * moved since it was read, `expectedRevision`) — or only diffed on `dryRun`
 * (the helper in spec-staging.ts, shared with spec-sync-tools.ts).
 */

import * as fs from 'fs';
import * as path from 'path';
import type { SharedToolDefinition } from './shared-tool-registry';
import { FILE_PARAM, FIRST_LOOK, failure, json, liveDeps, resolveInput, toWorkspacePath, type SpecToolDeps } from './spec-tool-common';
import { stage, withScratch, writeBack } from './spec-staging';
import { DartBinaryMissing, dartBinariesHelp, type BinaryRun } from '../services/dartBinariesStatus';
import { readSpecCheckRun, runSpecChecks, type SpecCheck, type SpecCheckReport } from '../services/spec-checks';
import { SPEC_COMMANDS } from '../services/tomspecsCalls';
import { isSpecRoot, parseSpecStatusMarkdown } from '../services/specStatus';
import { CHANGE_ITEMS_PARAM, ReleaseWriteRefusal, releaseCommandArgs, releaseMarking, releaseMarksAnswer } from './spec-release-marks';

/** How a check is run: `tomspecs :spec-<check>` with the arguments; replaceable in a test. */
export type SpecChecksRunner = (check: SpecCheck, args: string[], options: { specRoot?: string }) => Promise<BinaryRun>;

export interface SpecChecksDeps extends SpecToolDeps {
    runChecks?: SpecChecksRunner;
}

const runnerOf = (deps: SpecChecksDeps): SpecChecksRunner => deps.runChecks ?? ((check, args, options) => runSpecChecks(check, args, options));

/** The answer for a missing binary, any other failure, or the run's report. */
function answerFor(report: SpecCheckReport, extra: Record<string, unknown> = {}): string {
    const ok = report.outcome === 'clean' || report.outcome === 'findings';
    const { check, outcome, exitCode, findings, summary, lines, stderr, code } = report;
    return json({
        ok, ...(code ? { code } : {}), check, outcome, exitCode, findingCount: findings.length, findings, summary,
        ...(lines.length ? { lines } : {}),
        ...(stderr.length ? (ok ? { stderr } : { error: stderr.join('\n') || `tomspecs ${SPEC_COMMANDS[check] ?? check} exited ${exitCode}` }) : {}),
        ...extra,
    });
}

function missingOrFailure(e: unknown): string {
    if (e instanceof DartBinaryMissing) {
        return json({ ok: false, outcome: 'binaryMissing', error: e.message, expected: e.expected, ...dartBinariesHelp() });
    }
    if (e instanceof ReleaseWriteRefusal) { return json({ ok: false, code: e.code, error: e.message, ...e.details }); }
    return failure(e);
}

/** A read-only check: resolve the inputs, run, read the lines back. */
async function runReadOnly(deps: SpecChecksDeps, check: SpecCheck, args: string[], specRoot: string | undefined, extra?: (r: SpecCheckReport) => Record<string, unknown>): Promise<string> {
    try {
        const run = await runnerOf(deps)(check, args, { specRoot: specRoot ? resolveInput(deps, specRoot) : undefined });
        const report = readSpecCheckRun(check, run);
        return answerFor(report, extra?.(report));
    } catch (e) {
        return missingOrFailure(e);
    }
}

/** The check's output with the temporary copies' paths named as the files they stand for. */
function renamePaths(report: SpecCheckReport, renames: Array<[string, string]>): void {
    const fix = (s: string): string => renames.reduce((t, [from, to]) => t.split(from).join(to), s);
    report.lines = report.lines.map(fix);
    report.stderr = report.stderr.map(fix);
    report.findings = report.findings.map((f) => ({ ...f, text: fix(f.text) }));
}

// ---------------------------------------------------------------------------
// The read-only checks
// ---------------------------------------------------------------------------

export interface SpecDocumentCheckInput { file: string; specRoot?: string }

export function specRequiredFieldsImpl(deps: SpecChecksDeps, input: SpecDocumentCheckInput): Promise<string> {
    return guarded(() => runReadOnly(deps, 'required-fields', [resolveInput(deps, input.file)], undefined));
}

export function specFeatureRegisterImpl(deps: SpecChecksDeps, input: SpecDocumentCheckInput): Promise<string> {
    return guarded(() => runReadOnly(deps, 'feature-register', [resolveInput(deps, input.file)], undefined));
}

export function specBlueprintCoverageImpl(deps: SpecChecksDeps, input: SpecDocumentCheckInput): Promise<string> {
    return guarded(() => runReadOnly(deps, 'blueprint-coverage', [resolveInput(deps, input.file)], undefined));
}

/** The authorization check's input: a document (`file`), a document set (`files`), or `specRoot` alone (its `documents/`). */
export interface SpecAuthorizationCheckInput { file?: string; files?: string[]; specRoot?: string }

export function specAuthorizationCheckImpl(deps: SpecChecksDeps, input: SpecAuthorizationCheckInput): Promise<string> {
    const documents = [...(input.file ? [input.file] : []), ...(input.files ?? [])];
    if (!documents.length && !input.specRoot) {
        return Promise.resolve(json({ ok: false, code: 'usageError', error: 'Give `file`, `files` or `specRoot` (its documents/ are checked as one set).' }));
    }
    // Without a document the command reads every `*.tomspecs.yaml` of `<specRoot>/documents/`.
    return guarded(() => runReadOnly(deps, 'authorization', documents.map((f) => resolveInput(deps, f)), input.specRoot));
}

export interface SpecProjectIdeaCoverageInput { projectIdea: string; file: string; exclusions?: string; all?: boolean; specRoot?: string }

export function specProjectIdeaCoverageImpl(deps: SpecChecksDeps, input: SpecProjectIdeaCoverageInput): Promise<string> {
    return guarded(() => runReadOnly(deps, 'project-idea-coverage', [
        resolveInput(deps, input.projectIdea), resolveInput(deps, input.file),
        ...(input.exclusions ? ['--exclusions', resolveInput(deps, input.exclusions)] : []),
        ...(input.all ? ['--all'] : []),
    ], input.specRoot));
}

export interface SpecCoverageInput { sample: string; file: string; old?: string; tsv?: boolean; specRoot?: string }

export function specCoverageImpl(deps: SpecChecksDeps, input: SpecCoverageInput): Promise<string> {
    return guarded(() => withScratch(deps, async (dir) => {
        const tsvFile = path.join(dir, 'coverage.tsv');
        return runReadOnly(deps, 'coverage', [
            resolveInput(deps, input.sample), resolveInput(deps, input.file),
            ...(input.old ? [resolveInput(deps, input.old)] : []),
            ...(input.tsv ? ['--tsv', tsvFile] : []),
        ], input.specRoot, () => (input.tsv && fs.existsSync(tsvFile) ? { tsv: fs.readFileSync(tsvFile, 'utf8') } : {}));
    }));
}

/**
 * Copies the other documents of [documentAbs]'s set (the `*.tomspecs.yaml` beside it) into [dir], read only: the
 * check renders the staged copy as its set renders it, and the set is the folder the copy lies in.
 */
function copySetSiblings(documentAbs: string, dir: string): void {
    const folder = path.dirname(documentAbs);
    if (!fs.existsSync(folder)) { return; }
    for (const name of fs.readdirSync(folder)) {
        const from = path.join(folder, name);
        if (!name.endsWith('.tomspecs.yaml') || from === documentAbs || fs.existsSync(path.join(dir, name))) { continue; }
        if (fs.statSync(from).isFile()) { fs.copyFileSync(from, path.join(dir, name)); }
    }
}

/** Input errors (a path outside the workspace) answer like the check's own refusals. */
async function guarded(work: () => Promise<string>): Promise<string> {
    try { return await work(); } catch (e) { return missingOrFailure(e); }
}

// ---------------------------------------------------------------------------
// The two writes
// ---------------------------------------------------------------------------

export interface SpecImportAnswersInput {
    file: string;
    rendition: string;
    dryRun?: boolean;
    allowOtherEdits?: boolean;
    /** Import one section's edits (a document path or a heading's anchor); an edit anywhere else is refused. */
    section?: string;
    expectedRevision?: string;
    /** In a release in work, with `allowOtherEdits` or `section`: the change items the edits serve (default the run's `active-change-items`). */
    changeItems?: string[] | string;
}

export function specImportAnswersImpl(deps: SpecChecksDeps, input: SpecImportAnswersInput): Promise<string> {
    return guarded(() => withScratch(deps, async (dir) => {
        const yaml = { ...stage(deps, dir, input.file, path.basename(input.file)), expectedRevision: input.expectedRevision };
        const md = stage(deps, dir, input.rendition, path.basename(input.rendition));
        copySetSiblings(yaml.abs, dir);
        // In a release in work an import that edits the text (other edits, a section) writes release change marks;
        // answers alone are annotations and need no change item (spec-release-marks.ts).
        const editsText = input.allowOtherEdits === true || !!input.section?.trim();
        const marking = editsText ? releaseMarking(deps, yaml.abs, { changeItems: input.changeItems }) : null;
        // The check writes the copies (the YAML in place, the rendition regenerated); the store writes the files.
        const run = await runnerOf(deps)('import-answers', [...(input.allowOtherEdits ? ['--allow-other-edits'] : []), ...(input.section?.trim() ? ['--section', input.section.trim()] : []), ...releaseCommandArgs(marking), yaml.copy, md.copy], {});
        const report = readSpecCheckRun('import-answers', run);
        renamePaths(report, [[yaml.copy, toWorkspacePath(deps, yaml.abs)], [md.copy, toWorkspacePath(deps, md.abs)]]);
        if (report.outcome === 'usageError' || report.outcome === 'refused') { return answerFor(report, { files: [] }); }
        const files = await writeBack(deps, [yaml, md], input.dryRun === true);
        return answerFor(report, { dryRun: input.dryRun === true, files, ...releaseMarksAnswer(marking) });
    }));
}

export interface SpecQuestionRegisterInput {
    file: string;
    index: string;
    write?: boolean;
    dryRun?: boolean;
    expectedRevision?: string;
    specRoot?: string;
}

export function specQuestionRegisterImpl(deps: SpecChecksDeps, input: SpecQuestionRegisterInput): Promise<string> {
    if (!input.write) {
        return guarded(() => runReadOnly(deps, 'question-register', [resolveInput(deps, input.file), resolveInput(deps, input.index)], input.specRoot));
    }
    return guarded(() => withScratch(deps, async (dir) => {
        // The document is read where it is (its spec root holds checks/question_register.yaml); the index is a copy.
        const index = { ...stage(deps, dir, input.index, path.basename(input.index)), expectedRevision: input.expectedRevision };
        const specRoot = input.specRoot ? resolveInput(deps, input.specRoot) : undefined;
        const run = await runnerOf(deps)('question-register', [resolveInput(deps, input.file), index.copy, '--write'], { specRoot });
        const report = readSpecCheckRun('question-register', run);
        renamePaths(report, [[index.copy, toWorkspacePath(deps, index.abs)]]);
        if (report.outcome === 'usageError') { return answerFor(report, { files: [] }); }
        const files = await writeBack(deps, [index], input.dryRun === true);
        return answerFor(report, { dryRun: input.dryRun === true, files });
    }));
}

// ---------------------------------------------------------------------------
// FREM from git
// ---------------------------------------------------------------------------

export interface SpecFillFremInput {
    file: string;
    /** The rendition written in the same run; default the `<document>.tomspecs.md` beside it, when there is one. */
    rendition?: string;
    dryRun?: boolean;
    expectedRevision?: string;
}

/** The rendition beside `yamlAbs` (`<doc>.tomspecs.yaml` → `<doc>.tomspecs.md`), when it exists. */
function siblingRendition(yamlAbs: string): string | undefined {
    const md = yamlAbs.replace(/\.yaml$/, '.md');
    return md !== yamlAbs && fs.existsSync(md) ? md : undefined;
}

/**
 * The store's checks of a file about to be written outside it: refused (SomDocumentError `dirtyInEditor` /
 * `revisionConflict`) when dirty in an editor or not at `expectedRevision`. A dry write of the text as it is: nothing is
 * written. Answers the revision checked.
 */
async function checkWritable(deps: SpecToolDeps, abs: string, expectedRevision?: string): Promise<string> {
    const { text, revision } = deps.store.readText(abs);
    await deps.store.writeText(abs, text, { baseRevision: revision, expectedRevision, dryRun: true });
    return revision;
}

export function specFillFremImpl(deps: SpecChecksDeps, input: SpecFillFremInput): Promise<string> {
    return guarded(async () => {
        const dryRun = input.dryRun === true;
        const yamlAbs = resolveInput(deps, input.file);
        if (!fs.existsSync(yamlAbs)) { return json({ ok: false, code: 'notFound', error: `No file ${toWorkspacePath(deps, yamlAbs)}.` }); }
        const renditionAbs = input.rendition ? resolveInput(deps, input.rendition) : siblingRendition(yamlAbs);
        const before = await checkWritable(deps, yamlAbs, input.expectedRevision);
        if (renditionAbs && fs.existsSync(renditionAbs)) { await checkWritable(deps, renditionAbs); }
        const run = await runnerOf(deps)('fill-frem', [yamlAbs, ...(dryRun ? ['--dry-run'] : renditionAbs ? ['--rendition', renditionAbs] : [])], {});
        const report = readSpecCheckRun('fill-frem', run);
        const renames: Array<[string, string]> = [[yamlAbs, toWorkspacePath(deps, yamlAbs)]];
        if (renditionAbs) { renames.push([renditionAbs, toWorkspacePath(deps, renditionAbs)]); }
        renamePaths(report, renames);
        const files: Array<Record<string, unknown>> = [];
        if (!dryRun) {
            const after = deps.store.readText(yamlAbs).revision;
            if (after !== before) { files.push({ file: toWorkspacePath(deps, yamlAbs), written: true, revision: after }); }
            if (renditionAbs && report.lines.some((l) => l.startsWith('rendition '))) {
                files.push({ file: toWorkspacePath(deps, renditionAbs), written: true, revision: deps.store.readText(renditionAbs).revision });
            }
        }
        return answerFor(report, { dryRun, files });
    });
}

// ---------------------------------------------------------------------------
// The status matrix
// ---------------------------------------------------------------------------

export interface SpecStatusInput {
    specRoot: string;
}

/**
 * A spec root's status matrix (`tomspecs :spec-status --dry-run`): read-only — the matrix is printed, not written to
 * `quality/status.md` (the Process status editor writes it). Answers the summary lines and, per phase, every
 * document's stage and the counts behind it.
 */
export function specStatusImpl(deps: SpecChecksDeps, input: SpecStatusInput): Promise<string> {
    return guarded(async () => {
        const root = resolveInput(deps, input.specRoot);
        const probe = {
            isDirectory: (abs: string): boolean => { try { return fs.statSync(abs).isDirectory(); } catch { return false; } },
            list: (abs: string): string[] => { try { return fs.readdirSync(abs); } catch { return []; } },
        };
        if (!probe.isDirectory(root)) { return json({ ok: false, code: 'notFound', error: `No folder ${toWorkspacePath(deps, root)}.` }); }
        if (!isSpecRoot(root, probe)) {
            return json({ ok: false, code: 'noSpecRoot', error: `${toWorkspacePath(deps, root)} is no spec root: it needs documents/*.tomspecs.yaml and the process's folders (quality/, checks/, changes/ or the phase folders).` });
        }
        const run = await runnerOf(deps)('status', [root, '--dry-run'], {});
        if (run.exitCode !== 0) {
            return json({ ok: false, outcome: 'usageError', exitCode: run.exitCode, error: (run.stderr || run.stdout).trim() || `tomspecs :spec-status exited ${run.exitCode}` });
        }
        const report = parseSpecStatusMarkdown(run.stdout);
        return json({
            ok: true,
            specRoot: toWorkspacePath(deps, root),
            summary: report.summary,
            phases: report.phases.map((p) => ({
                phase: p.phase,
                sentence: p.sentence,
                documents: p.documents.map((d) => {
                    const detail = p.details.find((x) => x.id === d.id);
                    return { ...d, ...(detail ? { questions: detail.questions, comments: detail.comments, marks: detail.marks, schemaFindings: detail.schema, instanceFindings: detail.instance, setFindings: detail.set, lastRound: detail.lastRound, gate: detail.gate } : {}) };
                }),
            })),
            file: toWorkspacePath(deps, path.join(root, 'quality', 'status.md')),
        });
    });
}

// ---------------------------------------------------------------------------
// The tool definitions
// ---------------------------------------------------------------------------

const COMMON =
    ' Answers `{ok, check, outcome, exitCode, findingCount, findings: [{kind, text}], summary}` — `outcome` `clean` (exit 0) or `findings` (exit 1);'
    + ' `usageError` / `refused` (exit 2) and `binaryMissing` (no tomspecs for this platform, with `help` and `page`) with ok false.'
    + ' Runs the bundled tomspecs (tom_specs_clitool); the project\'s data is read from `<spec root>/checks/`.'
    + FIRST_LOOK;

const SPEC_ROOT_PARAM = {
    type: 'string',
    description: 'The spec root whose `checks/` folder holds the project\'s data. Default: the nearest folder above the document holding `checks/`, else the document folder\'s parent.',
};
const YAML_FILE = { ...FILE_PARAM, description: 'The specification document (`*.tomspecs.yaml`), workspace-relative or absolute (inside the workspace).' };
const TAGS = ['tomspecs', 'spec-checks', 'tom-ai-chat'];

export const SPEC_IMPORT_ANSWERS_TOOL: SharedToolDefinition<SpecImportAnswersInput> = {
    name: 'tomAi_specImportAnswers',
    displayName: 'TomSpecs: Import Answers',
    description:
        'Import the answers typed into a document\'s rendition (`*.tomspecs.md`) into its YAML, in place and verified (tomspecs :spec-import-answers), then regenerate the rendition. A rendition that differs in more than answers is refused (`refused`, the REFUSED lines) unless `allowOtherEdits` (narrative values replaced too). `section` (a path or heading anchor) imports the edits of that section instead — fields, items, headlines; others refused. Both files are written through the editor checks: refused when dirty in an editor or changed since read (`expectedRevision` for the YAML); `dryRun` answers the diffs and writes nothing. `summary.imported` lists the answers (question id, path, first line), `files` what was written.'
        + COMMON,
    tags: TAGS,
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        properties: {
            file: YAML_FILE,
            rendition: { type: 'string', description: 'The rendition the answers were typed into (`*.tomspecs.md`).' },
            dryRun: { type: 'boolean', description: 'Answer the diffs, write nothing. Default false.' },
            allowOtherEdits: { type: 'boolean', description: 'Also take other narrative values changed in the rendition. Default false.' },
            section: { type: 'string', description: 'Import this section\'s edits only: a document path or the anchor of its heading in the rendition.' },
            expectedRevision: { type: 'string', description: 'The YAML\'s `revision` from the last read; refused when it changed since.' },
            changeItems: CHANGE_ITEMS_PARAM,
        },
        required: ['file', 'rendition'],
    },
    execute: async (input) => specImportAnswersImpl(liveDeps(), input),
};

export const SPEC_REQUIRED_FIELDS_TOOL: SharedToolDefinition<SpecDocumentCheckInput> = {
    name: 'tomAi_specRequiredFields',
    displayName: 'TomSpecs: Required Fields',
    description:
        'Every form holds the fields the model marks required, and its int, bool and enum fields hold values of their type; the Blueprint\'s ISO/IEC 25010 cross-map (`I25CV`) has exactly one entry per characteristic (tomspecs :spec-required-fields). Findings `MISSING` / `TYPE` / `ISO25010`; `summary` {forms, missing, badTypes, iso25010}.'
        + COMMON,
    tags: TAGS,
    readOnly: true,
    inputSchema: { type: 'object', properties: { file: YAML_FILE }, required: ['file'] },
    execute: async (input) => specRequiredFieldsImpl(liveDeps(), input),
};

export const SPEC_QUESTION_REGISTER_TOOL: SharedToolDefinition<SpecQuestionRegisterInput> = {
    name: 'tomAi_specQuestionRegister',
    displayName: 'TomSpecs: Question Register',
    description:
        'A question index file against the document\'s question blocks (tomspecs :spec-question-register; conventions from `checks/question_register.yaml`). Findings `REGISTER`; `summary` {indexRows, blocks, waiting, waitingStarred, findings, answeredNotApplied}. `write: true` rewrites the index\'s status counts, the sentence below them and the id range (refused when the index is dirty in an editor or changed since read; `expectedRevision`, `dryRun` answers the diff).'
        + COMMON,
    tags: TAGS,
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        properties: {
            file: YAML_FILE,
            index: { type: 'string', description: 'The question index (`*.md`), e.g. questions.sbp.md.' },
            write: { type: 'boolean', description: 'Rewrite the index\'s counts. Default false.' },
            dryRun: { type: 'boolean', description: 'With `write`: answer the diff, write nothing.' },
            expectedRevision: { type: 'string', description: 'With `write`: the index\'s `revision` from the last read.' },
            specRoot: SPEC_ROOT_PARAM,
        },
        required: ['file', 'index'],
    },
    execute: async (input) => specQuestionRegisterImpl(liveDeps(), input),
};

export const SPEC_FEATURE_REGISTER_TOOL: SharedToolDefinition<SpecDocumentCheckInput> = {
    name: 'tomAi_specFeatureRegister',
    displayName: 'TomSpecs: Feature Register',
    description:
        'Every functional requirement linked by exactly one feature; every linked id and prototype feature resolving; the stated total matching (tomspecs :spec-feature-register, on a solution blueprint). Findings `FEATURES`; `summary` {features, functionalRequirements, prototypeFeatures, findings}.'
        + COMMON,
    tags: TAGS,
    readOnly: true,
    inputSchema: { type: 'object', properties: { file: YAML_FILE }, required: ['file'] },
    execute: async (input) => specFeatureRegisterImpl(liveDeps(), input),
};

export const SPEC_BLUEPRINT_COVERAGE_TOOL: SharedToolDefinition<SpecDocumentCheckInput> = {
    name: 'tomAi_specBlueprintCoverage',
    displayName: 'TomSpecs: Blueprint Coverage',
    description:
        'The Blueprint\'s upper-level lists against its lower levels: every requirement (FRE, TERQ, SECRQ, ORRQ) named by exactly one in-scope item; every handler a custom authorization requirement names declared in the access handler registry, and every declared one named; every operation naming a screen among its caller screens named by an action of that screen, and the other way round (tomspecs :spec-blueprint-coverage, on a solution blueprint). Findings `COVERAGE` (`<rule> [<id>] — <message>`; rules scopeUnassigned, scopeAssignedTwice, handlerUndeclared, handlerUnused, actionMissing, callerScreenMissing); `summary` {requirements, inScopeItems, handlers, operations, screenActions, findings}.'
        + COMMON,
    tags: TAGS,
    readOnly: true,
    inputSchema: { type: 'object', properties: { file: YAML_FILE }, required: ['file'] },
    execute: async (input) => specBlueprintCoverageImpl(liveDeps(), input),
};

export const SPEC_PROJECT_IDEA_COVERAGE_TOOL: SharedToolDefinition<SpecProjectIdeaCoverageInput> = {
    name: 'tomAi_specProjectIdeaCoverage',
    displayName: 'TomSpecs: Project Idea Coverage',
    description:
        'Every Project Idea id cited by a requirement\'s source, carried by a covered id, or excluded by a record (tomspecs :spec-idea-coverage; exclusions from `checks/project_idea_coverage.yaml` or `exclusions`). Findings: the `uncovered` ids and `UNKNOWN` exclusions; `summary.entries` each id that is not plainly covered ({class, id, kind, detail}; `all` lists the covered too), `summary.classes` the counts per class.'
        + COMMON,
    tags: TAGS,
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            projectIdea: { type: 'string', description: 'The Project Idea (`*.md`).' },
            file: YAML_FILE,
            exclusions: { type: 'string', description: 'An exclusions YAML instead of `checks/project_idea_coverage.yaml`.' },
            all: { type: 'boolean', description: 'List the covered ids too. Default false.' },
            specRoot: SPEC_ROOT_PARAM,
        },
        required: ['projectIdea', 'file'],
    },
    execute: async (input) => specProjectIdeaCoverageImpl(liveDeps(), input),
};

export const SPEC_AUTHORIZATION_CHECK_TOOL: SharedToolDefinition<SpecAuthorizationCheckInput> = {
    name: 'tomAi_specAuthorizationCheck',
    displayName: 'TomSpecs: Authorization Check',
    description:
        'Operations, the role matrix, screens and use cases agree (tomspecs :spec-authorization; role model `checks/authorization_cross_check.yaml`, required) over a set: `file`, `files` (e.g. IFM, XDS, ISC, SAS) or `specRoot` alone (its `documents/`), each list read from the document holding it. Findings one per item, `kind` the check (A … J screen access); `summary` {sources (each list\'s document), checks, warnings (G, I), notes, operations, screens, useCases}. None of the lists: refused, `code: \'nothingToCheck\'`.'
        + COMMON,
    tags: TAGS,
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            file: { ...YAML_FILE, description: `${YAML_FILE.description} Or pass \`files\`, or \`specRoot\` alone.` },
            files: { type: 'array', items: { type: 'string' }, description: 'The documents of the set (`*.tomspecs.yaml`), checked as one: each list read from the document that holds it.' },
            specRoot: { type: 'string', description: 'The spec root: its `checks/` holds the role model. Alone (no `file`, no `files`) every `*.tomspecs.yaml` of its `documents/` is checked. Default with documents: the nearest folder above the first one holding `checks/`.' },
        },
    },
    execute: async (input) => specAuthorizationCheckImpl(liveDeps(), input),
};

export const SPEC_COVERAGE_TOOL: SharedToolDefinition<SpecCoverageInput> = {
    name: 'tomAi_specCoverage',
    displayName: 'TomSpecs: Coverage',
    description:
        'How much of the model the document fills, per configured row, and the class of every empty section (tomspecs :spec-coverage; rows and reasons from `checks/coverage_rows.yaml` and `coverage_reasons.yaml`, both required). `summary.table` is the report\'s lines; `tsv: true` adds `tsv`, the empty sections as tab-separated text. Always exit 0.'
        + COMMON,
    tags: TAGS,
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            sample: { type: 'string', description: 'The full-model sample (`*.tomspecs.yaml`), e.g. tom_som_conformance/samples/exercise_full_model.tomspecs.yaml.' },
            file: YAML_FILE,
            old: { type: 'string', description: 'An older version of the document, to compare with.' },
            tsv: { type: 'boolean', description: 'Add the TSV of the empty sections. Default false.' },
            specRoot: SPEC_ROOT_PARAM,
        },
        required: ['sample', 'file'],
    },
    execute: async (input) => specCoverageImpl(liveDeps(), input),
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const SPEC_FILL_FREM_TOOL: SharedToolDefinition<SpecFillFremInput> = {
    name: 'tomAi_specFillFrem',
    displayName: 'TomSpecs: Fill FREM from git',
    description:
        'Every functional requirement\'s `FREM` (version, last modified, modified by) from the document\'s git history (tomspecs :spec-fill-frem); the document must be committed, a long history takes minutes. `summary.fills`: each requirement (`changes` false when already right) with its revision entry and commit; findings `REVISION`, `NOREVISION`, `DUPLICATE` (the fills are written all the same). Refused when the document or its rendition is dirty in an editor or the document changed since read (`expectedRevision`); `dryRun` writes nothing. The rendition (default the `*.tomspecs.md` beside it) is written in the same run; `files` lists what was written.'
        + COMMON,
    tags: TAGS,
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        properties: {
            file: YAML_FILE,
            rendition: { type: 'string', description: 'The rendition written with it (`*.tomspecs.md`). Default: the one beside the document, when there is one.' },
            dryRun: { type: 'boolean', description: 'Answer the fills and findings, write nothing. Default false.' },
            expectedRevision: { type: 'string', description: 'The document\'s `revision` from the last read; refused when it changed since.' },
        },
        required: ['file'],
    },
    approvalSummary: (input) => `Fill FREM of ${input.file} from its git history${input.dryRun ? ' (dry run)' : ''}`,
    execute: async (input) => specFillFremImpl(liveDeps(), input),
};

export const SPEC_STATUS_TOOL: SharedToolDefinition<SpecStatusInput> = {
    name: 'tomAi_specStatus',
    displayName: 'TomSpecs: Status matrix',
    description:
        'A spec root\'s status matrix (tomspecs :spec-status --dry-run; writes nothing): every document of the spec root in the document quality sequence — `status` DRAFT, REVIEW, VERIFY or ACCEPTED with the stage marks `draft`, `review`, `verify`, `accepted` — and the counts behind it (`questions`, `comments`, `marks`, `schemaFindings`, `instanceFindings`, `setFindings`), its last review round and its gate, per phase with the phase\'s sentence (accepted documents, the latest gate reports); `summary` one line per phase, the lines a commit message carries. Derived from the documents, the step folders and the gate reports; a large spec root takes about a minute (the document-set validation). Answers `{ok, specRoot, summary, phases: [{phase, sentence, documents}], file}` — `file` the `quality/status.md` the Process status editor writes; `noSpecRoot` for a folder without documents/*.tomspecs.yaml and the process\'s folders, `binaryMissing` (with `help` and `page`) without tomspecs for this platform.'
        + FIRST_LOOK,
    tags: TAGS,
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            specRoot: { type: 'string', description: 'The spec root (e.g. `tom_uam/tom_specs`): the folder holding `documents/` and the process\'s phase, quality and checks folders. Workspace-relative or absolute.' },
        },
        required: ['specRoot'],
    },
    execute: async (input) => specStatusImpl(liveDeps(), input),
};

export const SPEC_CHECKS_TOOLS: SharedToolDefinition<any>[] = [
    SPEC_IMPORT_ANSWERS_TOOL,
    SPEC_REQUIRED_FIELDS_TOOL,
    SPEC_QUESTION_REGISTER_TOOL,
    SPEC_FEATURE_REGISTER_TOOL,
    SPEC_BLUEPRINT_COVERAGE_TOOL,
    SPEC_PROJECT_IDEA_COVERAGE_TOOL,
    SPEC_AUTHORIZATION_CHECK_TOOL,
    SPEC_COVERAGE_TOOL,
    SPEC_FILL_FREM_TOOL,
    SPEC_STATUS_TOOL,
];
