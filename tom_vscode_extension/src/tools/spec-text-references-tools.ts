/**
 * tomAi_specTextReferences — the identifiers a TomSpecs document set's texts name, run as the bundled
 * `tomspecs :spec-text-references <documents> [--spec-root <dir>] --json` (tom_specs_clitool, doc/process_checks.md
 * § References written in a text). Read-only; the command always exits 0: what it finds are warnings, leads a person
 * judges.
 *
 * - **What is read:** the code spans of every value's prose (fenced code and blockquotes left out) — section ids,
 *   `Entity.attribute`, `EnumName.value`, and the kinds the project names by pattern in
 *   `<spec root>/checks/text_references.yaml` (operations, members, message keys, entitlements, error codes, settings,
 *   jobs, rules, requirements) — and the whole text for use-case extensions (`UC-12 extension 2a`) and REST shapes in
 *   operations and interfaces that are not REST; each resolved against the set's registries.
 * - **The documents:** `files`, or a `release` (`<product>@<version>`: its own `documents/`).
 * - **A document dirty in an editor** is read as its editor holds it: its text is staged into a scratch folder of
 *   `ztmp/` (the answer names it, `readFromEditor`).
 * - **The spec root** is `specRoot`, else the one the command takes for the first document of record — the nearest
 *   folder holding `checks/` up to four levels above it, else the document folder's parent — passed as `--spec-root`,
 *   so a staged copy is read with the same patterns.
 *
 * The section ids a text names are also findings of the validation: `danglingProseReference` (`:spec-validate`'s
 * instance tier, tomAi_specValidate) and, across a set, `crossProseReferenceDangling` (`:spec-sync-report`,
 * tomAi_specSyncReport).
 */

import * as fs from 'fs';
import * as path from 'path';
import type { SharedToolDefinition } from './shared-tool-registry';
import { FIRST_LOOK, failure, json, liveDeps, resolveInput, toWorkspacePath, type SpecToolDeps } from './spec-tool-common';
import { stage, withScratch, type Staged } from './spec-staging';
import { liveReleaseDeps, releaseDocuments, resolveRelease, ReleaseInputError, type SpecReleaseDeps } from './spec-release-tools';
import { defaultLintSpecRoot } from './spec-lint-tools';
import { BinaryRunTimedOut, DartBinaryMissing, dartBinariesHelp, type BinaryRun } from '../services/dartBinariesStatus';
import { readSpecJsonRun, runSpecSync } from '../services/spec-checks';

/** How `tomspecs :spec-text-references <args>` runs; replaceable in a test. */
export type SpecTextReferencesRunner = (args: string[]) => Promise<BinaryRun>;

export interface SpecTextReferencesDeps extends SpecToolDeps, Partial<Pick<SpecReleaseDeps, 'release'>> {
    runTextReferences?: SpecTextReferencesRunner;
}

export interface SpecTextReferencesInput {
    files?: string[];
    release?: string;
    /** The spec root whose `checks/text_references.yaml` holds the project's patterns (`--spec-root`). */
    specRoot?: string;
    limit?: number;
}

export const SPEC_TEXT_REFERENCES_DEFAULT_LIMIT = 200;

/** The warnings of `:spec-text-references`, in the order its report counts them. */
export const TEXT_REFERENCE_WARNINGS = [
    'unknownSectionId', 'unknownAttribute', 'unknownEnumValue', 'unknownIdentifier', 'unknownUseCase', 'unknownExtension', 'restShape',
] as const;

/** The validation codes for a section id a text names that resolves to nothing (instance tier; across a set). */
export const PROSE_REFERENCE_CODES = { instance: 'danglingProseReference', set: 'crossProseReferenceDangling' } as const;

class TextReferencesInputError extends Error {
    constructor(readonly code: string, message: string) { super(message); }
}

const defaultRunner: SpecTextReferencesRunner = (args) => runSpecSync('text-references', args);

/** The spec root `:spec-text-references` takes for `document` (`specRootOf` in tom_specs_clitool). */
export function commandSpecRoot(document: string): string {
    return defaultLintSpecRoot(document) ?? path.dirname(path.dirname(path.resolve(document)));
}

/** The documents asked for (absolute). */
function documentsOf(deps: SpecTextReferencesDeps, input: SpecTextReferencesInput): string[] {
    const given = (input.files ?? []).map((f) => String(f).trim()).filter(Boolean);
    const release = input.release?.trim();
    if (!!release === given.length > 0) {
        throw new TextReferencesInputError('usageError', 'Give `files` (the documents) or a `release` (`<product>@<version>`: its own documents), one of them.');
    }
    const files = release
        ? releaseDocuments(resolveRelease({ ...deps, release: deps.release ?? { root: '', questsRoot: '' } } as SpecReleaseDeps, release))
        : given.map((f) => resolveInput(deps, f));
    if (!files.length) { throw new TextReferencesInputError('usageError', `${release} has no *.tomspecs.yaml in its documents/.`); }
    for (const abs of files) {
        if (!abs.endsWith('.tomspecs.yaml')) { throw new TextReferencesInputError('usageError', `${toWorkspacePath(deps, abs)} is no *.tomspecs.yaml: :spec-text-references reads the YAML of a document.`); }
        if (!fs.existsSync(abs)) { throw new TextReferencesInputError('usageError', `No file ${toWorkspacePath(deps, abs)}.`); }
    }
    return files;
}

export function specTextReferencesImpl(deps: SpecTextReferencesDeps, input: SpecTextReferencesInput): Promise<string> {
    return (async () => {
        try {
            const files = documentsOf(deps, input);
            const given = input.specRoot?.trim();
            const specRoot = given ? resolveInput(deps, given) : commandSpecRoot(files[0]);
            if (given && !(fs.existsSync(specRoot) && fs.statSync(specRoot).isDirectory())) {
                throw new TextReferencesInputError('usageError', `No folder ${toWorkspacePath(deps, specRoot)}: \`specRoot\` is the spec root whose checks/text_references.yaml holds the project's patterns.`);
            }
            return await withScratch(deps, async (dir) => {
                // A document dirty in an editor: its editor's text, staged (its file name kept); the others where they are.
                const staged: Staged[] = [];
                const args = files.map((abs, i) => {
                    if (!deps.store.isDirty(abs)) { return abs; }
                    const s = stage(deps, dir, abs, path.join(String(i), path.basename(abs)));
                    staged.push(s);
                    return s.copy;
                });
                const run = readSpecJsonRun('text-references', await (deps.runTextReferences ?? defaultRunner)([...args, '--spec-root', specRoot, '--json']));
                if (run.outcome === 'binaryOutdated') {
                    return json({ ok: false, code: 'binaryOutdated', error: 'The bundled tomspecs does not know :spec-text-references (built before it existed): rebuild the extension\'s binaries (./compile_and_install.sh) and reload the window.', ...dartBinariesHelp() });
                }
                if (run.outcome !== 'clean' && run.outcome !== 'findings') {
                    const error = staged.reduce((t, s) => t.split(s.copy).join(toWorkspacePath(deps, s.abs)), run.stderr.join('\n')) || `tomspecs :spec-text-references exited ${run.exitCode}`;
                    return json({ ok: false, code: run.outcome === 'refused' ? String(run.refused?.code ?? 'refused') : run.outcome, exitCode: run.exitCode, ...(run.refused ? { refused: run.refused } : {}), error });
                }
                const report = run.json ?? {};
                // The command names a document by its file name; the answer names the document of record.
                const byName = new Map<string, string>();
                for (const abs of files) { byName.set(path.basename(abs), byName.has(path.basename(abs)) ? '' : abs); }
                const documentOf = (name: string): string => {
                    const abs = byName.get(path.basename(name));
                    return abs ? toWorkspacePath(deps, abs) : name;
                };
                const all = (Array.isArray(report.warnings) ? report.warnings as Array<Record<string, unknown>> : []).map((w) => ({
                    code: String(w.code ?? ''),
                    document: documentOf(String(w.document ?? '')),
                    path: String(w.path ?? ''),
                    field: typeof w.field === 'string' ? w.field : null,
                    id: String(w.id ?? ''),
                    message: String(w.message ?? ''),
                }));
                const limit = Math.max(1, Math.floor(input.limit ?? SPEC_TEXT_REFERENCES_DEFAULT_LIMIT));
                const counts = report.counts && typeof report.counts === 'object' ? report.counts as Record<string, number> : {};
                const readFromEditor = staged.map((s) => toWorkspacePath(deps, s.abs));
                return json({
                    ok: true,
                    clean: all.length === 0,
                    values: Number(report.values ?? 0),
                    identifiers: Number(report.identifiers ?? 0),
                    counts,
                    warningCount: all.length,
                    warnings: all.slice(0, limit),
                    ...(all.length > limit ? { truncated: true } : {}),
                    specRoot: toWorkspacePath(deps, specRoot),
                    documents: files.map((f) => toWorkspacePath(deps, f)),
                    ...(readFromEditor.length ? { readFromEditor } : {}),
                });
            }, 'tom-spec-text-references-');
        } catch (e) {
            if (e instanceof DartBinaryMissing) { return json({ ok: false, code: 'binaryMissing', error: e.message, expected: e.expected, ...dartBinariesHelp() }); }
            if (e instanceof BinaryRunTimedOut) { return json({ ok: false, code: 'timedOut', error: e.message, timeoutMs: e.timeoutMs }); }
            if (e instanceof TextReferencesInputError || e instanceof ReleaseInputError) { return json({ ok: false, code: e.code, error: e.message }); }
            return failure(e);
        }
    })();
}

export const SPEC_TEXT_REFERENCES_TOOL: SharedToolDefinition<SpecTextReferencesInput> = {
    name: 'tomAi_specTextReferences',
    displayName: 'TomSpecs: Text References',
    description:
        'The identifiers a TomSpecs document set\'s texts name, against its registries (tomspecs :spec-text-references): code spans (section ids, `Entity.attribute`, `EnumName.value`, and the kinds of `<specRoot>/checks/text_references.yaml`), use-case extensions (`UC-12 extension 2a`) and REST shapes outside REST. Read-only; warnings only (unknownSectionId, unknownAttribute, unknownEnumValue, unknownIdentifier, unknownUseCase, unknownExtension, restShape). '
        + '`files` (`*.tomspecs.yaml`) or a `release` (`<product>@<version>`); a document dirty in an editor is read as its editor holds it (`readFromEditor`). `specRoot` defaults to the nearest folder holding `checks/` up to four levels above the first document. '
        + 'Answers `{ok, clean, values, identifiers, counts, warningCount, warnings: [{code, document, path, field, id, message}], truncated?, specRoot, documents, readFromEditor?}`; `limit` (200). '
        + 'A dangling section id in a text is also `danglingProseReference` (tomAi_specValidate) and `crossProseReferenceDangling` (tomAi_specSyncReport). Long form: doc/llm_tools.md §10.'
        + FIRST_LOOK,
    tags: ['tomspecs', 'check', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            files: { type: 'array', items: { type: 'string' }, description: 'The documents of the set (`*.tomspecs.yaml`), workspace-relative or absolute. Or pass `release`.' },
            release: { type: 'string', description: 'A release, `<product>@<version>` (a version alone: the quest\'s only product): its own documents (`releases/<version>/documents/`).' },
            specRoot: { type: 'string', description: 'The spec root whose `checks/text_references.yaml` holds the project\'s patterns. Default: the nearest folder holding `checks/` up to four levels above the first document, else its folder\'s parent.' },
            limit: { type: 'number', description: `Most warnings listed; \`warningCount\` and \`counts\` are always complete. Default ${SPEC_TEXT_REFERENCES_DEFAULT_LIMIT}.` },
        },
    },
    execute: async (input) => specTextReferencesImpl(input.release ? liveReleaseDeps() : liveDeps(), input),
};

export const SPEC_TEXT_REFERENCES_TOOLS: SharedToolDefinition<SpecTextReferencesInput>[] = [SPEC_TEXT_REFERENCES_TOOL];
