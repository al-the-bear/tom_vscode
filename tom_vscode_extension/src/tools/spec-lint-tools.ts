/**
 * tomAi_specLint — a TomSpecs document's Markdown values against the shared lint rules, run as the bundled
 * `tomspecs :spec-lint --json` (tom_specs_clitool `spec_lint.dart`; doc/process_checks.md § Linting a document's
 * values). Each value, in its canonical form, is linted by markdownlint-cli2 with the rules of the shared
 * `.markdownlint-cli2.yaml` (MD024 and MD041 left out); a finding is named by its document path, its form field and
 * its line in the value. Read-only.
 *
 * - **The documents:** `files`, or a `release` (`<product>@<version>`: its own `documents/`).
 * - **A document dirty in an editor** is linted as its editor holds it: its text is staged into a scratch folder of
 *   `ztmp/` and the copy is linted (the answer names it, `readFromEditor`); the others are linted where they are.
 * - **The rules:** the `.markdownlint-cli2.yaml` nearest above the first document of record (passed as `--config`,
 *   so a staged copy is held to the same rules); none above it: refused (`noLintConfig`).
 * - **markdownlint-cli2** runs through `npx --yes` in the login shell's environment (`agentSpawnEnv`): npx not on
 *   that PATH, or the command not running, is answered as `markdownlintMissing`.
 * - **The placeholders** left in values (`TBD`, `TODO`, ... and the project's own markers of
 *   `<spec root>/checks/placeholders.yaml`) are answered beside the findings, as warnings: `clean` is about the
 *   Markdown findings only; with `strict` a placeholder fails the run too (`passed`). The spec root is `specRoot`, else
 *   the nearest folder holding `checks/` up to four levels above the first document of record (as the command looks
 *   it up), passed as `--spec-root` so a staged copy is read with the same markers.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { SharedToolDefinition } from './shared-tool-registry';
import { FIRST_LOOK, failure, json, liveDeps, resolveInput, toWorkspacePath, type SpecToolDeps } from './spec-tool-common';
import { stage, withScratch, type Staged } from './spec-staging';
import { liveReleaseDeps, releaseDocuments, resolveRelease, ReleaseInputError, type SpecReleaseDeps } from './spec-release-tools';
import { BinaryRunTimedOut, DartBinaryMissing, dartBinariesHelp, type BinaryRun } from '../services/dartBinariesStatus';
import { readSpecJsonRun, SPEC_CHECKS_TIMEOUT_MS } from '../services/spec-checks';
import { runClitool } from '../services/tomspecsCalls';
import { agentSpawnEnv } from '../utils/loginShellEnv';

/** How `tomspecs :spec-lint <args>` runs (with the environment npx is looked up in); replaceable in a test. */
export type SpecLintRunner = (args: string[], env: NodeJS.ProcessEnv) => Promise<BinaryRun>;

export interface SpecLintDeps extends SpecToolDeps, Partial<Pick<SpecReleaseDeps, 'release'>> {
    runLint?: SpecLintRunner;
    /** The environment markdownlint-cli2 runs in (default: the login shell's). */
    env?: () => Promise<NodeJS.ProcessEnv>;
}

export interface SpecLintInput {
    files?: string[];
    release?: string;
    limit?: number;
    /** A placeholder left in a value fails the run (`--strict`). */
    strict?: boolean;
    /** The spec root whose `checks/placeholders.yaml` adds markers and reviewed places (`--spec-root`). */
    specRoot?: string;
}

export const SPEC_LINT_DEFAULT_LIMIT = 200;
export const SHARED_LINT_CONFIG = '.markdownlint-cli2.yaml';

class LintInputError extends Error {
    constructor(readonly code: string, message: string, readonly extra: Record<string, unknown> = {}) { super(message); }
}

const defaultRunner: SpecLintRunner = (args, env) =>
    runClitool({ tool: 'spec', args: ['lint', ...args] }, { timeoutMs: SPEC_CHECKS_TIMEOUT_MS, env });

/** The shared lint configuration nearest above `dir`; undefined when there is none. */
export function findSharedLintConfig(dir: string): string | undefined {
    for (let d = path.resolve(dir); ; d = path.dirname(d)) {
        const f = path.join(d, SHARED_LINT_CONFIG);
        if (fs.existsSync(f)) { return f; }
        if (path.dirname(d) === d) { return undefined; }
    }
}

/** How many folders above a document the command looks for its spec root (`specRootOf` in tom_specs_clitool). */
export const SPEC_ROOT_SEARCH_DEPTH = 4;

/** The spec root `:spec-lint` would take for `document`: the nearest folder holding `checks/`, up to four levels up. */
export function defaultLintSpecRoot(document: string): string | undefined {
    let dir = path.dirname(path.resolve(document));
    for (let depth = 0; depth < SPEC_ROOT_SEARCH_DEPTH; depth++) {
        if (fs.existsSync(path.join(dir, 'checks'))) { return dir; }
        if (path.dirname(dir) === dir) { return undefined; }
        dir = path.dirname(dir);
    }
    return undefined;
}

/** Whether `name` is an executable on `env`'s PATH. */
export function onPath(name: string, env: NodeJS.ProcessEnv): boolean {
    const exts = process.platform === 'win32' ? ['.cmd', '.exe', ''] : [''];
    return (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean)
        .some((dir) => exts.some((ext) => { try { return fs.statSync(path.join(dir, name + ext)).isFile(); } catch { return false; } }));
}

/** The documents asked for (absolute). */
function documentsOf(deps: SpecLintDeps, input: SpecLintInput): string[] {
    const given = (input.files ?? []).map((f) => String(f).trim()).filter(Boolean);
    const release = input.release?.trim();
    if (!!release === given.length > 0) {
        throw new LintInputError('usageError', 'Give `files` (the documents) or a `release` (`<product>@<version>`: its own documents), one of them.');
    }
    const files = release
        ? releaseDocuments(resolveRelease({ ...deps, release: deps.release ?? { root: '', questsRoot: '' } } as SpecReleaseDeps, release))
        : given.map((f) => resolveInput(deps, f));
    if (!files.length) { throw new LintInputError('usageError', `${release} has no *.tomspecs.yaml in its documents/.`); }
    for (const abs of files) {
        if (!abs.endsWith('.tomspecs.yaml')) { throw new LintInputError('usageError', `${toWorkspacePath(deps, abs)} is no *.tomspecs.yaml: :spec-lint reads the YAML of a document.`); }
        if (!fs.existsSync(abs)) { throw new LintInputError('usageError', `No file ${toWorkspacePath(deps, abs)}.`); }
    }
    return files;
}

const MARKDOWNLINT_MISSING = 'markdownlint-cli2 runs through npx (`npx --yes markdownlint-cli2`)';

export function specLintImpl(deps: SpecLintDeps, input: SpecLintInput): Promise<string> {
    return (async () => {
        try {
            const files = documentsOf(deps, input);
            const config = findSharedLintConfig(path.dirname(files[0]));
            if (!config) {
                throw new LintInputError('noLintConfig', `No ${SHARED_LINT_CONFIG} above ${toWorkspacePath(deps, files[0])}: the values are held to the shared lint rules, and there are none here.`);
            }
            const specRoot = input.specRoot?.trim() ? resolveInput(deps, input.specRoot.trim()) : defaultLintSpecRoot(files[0]);
            if (input.specRoot?.trim() && !(fs.existsSync(specRoot!) && fs.statSync(specRoot!).isDirectory())) {
                throw new LintInputError('usageError', `No folder ${toWorkspacePath(deps, specRoot!)}: \`specRoot\` is the spec root whose checks/placeholders.yaml adds markers.`);
            }
            const env = await (deps.env ?? (() => agentSpawnEnv()))();
            if (!deps.runLint && !onPath('npx', env)) {
                return json({ ok: false, code: 'markdownlintMissing', error: `${MARKDOWNLINT_MISSING}, and npx is not on the PATH: install Node.js (npx comes with npm), then reload the window.` });
            }
            return await withScratch(deps, async (dir) => {
                // A document dirty in an editor: its editor's text, staged; the others where they are.
                const staged: Staged[] = [];
                const args = files.map((abs, i) => {
                    if (!deps.store.isDirty(abs)) { return abs; }
                    const s = stage(deps, dir, abs, path.join(String(i), path.basename(abs)));
                    staged.push(s);
                    return s.copy;
                });
                const fileOf = new Map(args.map((a, i) => [path.resolve(a), files[i]]));
                const run = readSpecJsonRun('lint', await (deps.runLint ?? defaultRunner)([...args, '--config', config,
                    ...(specRoot ? ['--spec-root', specRoot] : []), ...(input.strict ? ['--strict'] : []), '--json'], env));
                if (run.outcome === 'refused' && run.refused?.code === 'markdownlintMissing') {
                    const command = Array.isArray(run.refused.command) ? (run.refused.command as unknown[]).join(' ') : 'npx --yes markdownlint-cli2';
                    return json({ ok: false, code: 'markdownlintMissing', command, error: `${MARKDOWNLINT_MISSING}, and \`${command}\` does not run: ${run.stderr.join(' ')}` });
                }
                if (run.outcome !== 'clean' && run.outcome !== 'findings') {
                    const error = staged.reduce((t, s) => t.split(s.copy).join(toWorkspacePath(deps, s.abs)), run.stderr.join('\n')) || `tomspecs :spec-lint exited ${run.exitCode}`;
                    if (run.outcome === 'binaryOutdated') {
                        return json({ ok: false, code: 'binaryOutdated', error: 'The bundled tomspecs does not know :spec-lint (built before it existed): rebuild the extension\'s binaries (./compile_and_install.sh) and reload the window.', ...dartBinariesHelp() });
                    }
                    return json({ ok: false, code: run.outcome === 'refused' ? String(run.refused?.code ?? 'refused') : run.outcome, exitCode: run.exitCode, ...(run.refused ? { refused: run.refused } : {}), error });
                }
                const limit = Math.max(1, Math.floor(input.limit ?? SPEC_LINT_DEFAULT_LIMIT));
                const reports = Array.isArray(run.json?.documents) ? run.json!.documents as Array<Record<string, unknown>> : [];
                const documents = reports.map((r) => {
                    const abs = fileOf.get(path.resolve(String(r.file))) ?? path.resolve(String(r.file));
                    const findings = (Array.isArray(r.findings) ? r.findings as Array<Record<string, unknown>> : []).map((f) => ({
                        path: String(f.path ?? ''), field: f.field ?? null, line: f.line ?? null, column: f.column ?? null,
                        rule: String(f.rule ?? ''), description: String(f.description ?? ''),
                    }));
                    const placeholders = (Array.isArray(r.placeholders) ? r.placeholders as Array<Record<string, unknown>> : []).map((x) => ({
                        path: String(x.path ?? ''), field: x.field ?? null, line: x.line ?? null, marker: String(x.marker ?? ''),
                    }));
                    return {
                        file: toWorkspacePath(deps, abs),
                        values: Number(r.values ?? 0),
                        findingCount: findings.length,
                        findings: findings.slice(0, limit),
                        ...(findings.length > limit ? { truncated: true } : {}),
                        placeholderCount: placeholders.length,
                        placeholders: placeholders.slice(0, limit),
                        ...(placeholders.length > limit ? { placeholdersTruncated: true } : {}),
                        ...(staged.some((s) => s.abs === abs) ? { readFromEditor: true } : {}),
                    };
                });
                const findingCount = documents.reduce((n, d) => n + d.findingCount, 0);
                const placeholderCount = documents.reduce((n, d) => n + d.placeholderCount, 0);
                return json({
                    ok: true, clean: findingCount === 0, findingCount, placeholderCount,
                    ...(input.strict ? { strict: true, passed: findingCount === 0 && placeholderCount === 0 } : {}),
                    config: toWorkspacePath(deps, config), ...(specRoot ? { specRoot: toWorkspacePath(deps, specRoot) } : {}), documents,
                });
            }, 'tom-spec-lint-');
        } catch (e) {
            if (e instanceof DartBinaryMissing) { return json({ ok: false, code: 'binaryMissing', error: e.message, expected: e.expected, ...dartBinariesHelp() }); }
            if (e instanceof BinaryRunTimedOut) { return json({ ok: false, code: 'timedOut', error: e.message, timeoutMs: e.timeoutMs }); }
            if (e instanceof LintInputError || e instanceof ReleaseInputError) { return json({ ok: false, code: e.code, error: e.message, ...e.extra }); }
            return failure(e);
        }
    })();
}

export const SPEC_LINT_TOOL: SharedToolDefinition<SpecLintInput> = {
    name: 'tomAi_specLint',
    displayName: 'TomSpecs: Lint Values',
    description:
        'A TomSpecs document\'s Markdown values against the shared lint rules (tomspecs :spec-lint): each value in its canonical form, linted by markdownlint-cli2 with the nearest `.markdownlint-cli2.yaml` (MD024 and MD041 left out, as in a rendition). Read-only. '
        + 'The documents: `files` (`*.tomspecs.yaml`) or a `release` (`<product>@<version>`: its own `documents/`). A document dirty in an editor is linted as its editor holds it (`readFromEditor`). '
        + 'The placeholders left in values (`TBD`, `TODO`, `FIXME`, ... and the markers of `<specRoot>/checks/placeholders.yaml`, whose `exceptions` mark reviewed places) are answered as warnings; `clean` is about the Markdown findings only. `strict`: a placeholder fails the run too (`passed`). `specRoot` defaults to the nearest folder holding `checks/` up to four levels above the first document. '
        + 'Answers `{ok, clean, findingCount, placeholderCount, strict?, passed?, config, specRoot?, documents: [{file, values, findingCount, findings: [{path, field, line, column, rule, description}], truncated?, placeholderCount, placeholders: [{path, field, line, marker}], placeholdersTruncated?, readFromEditor?}]}` — `line` counted in the value; at most `limit` (200) findings and placeholders per document. '
        + 'markdownlint-cli2 runs through npx: `markdownlintMissing` when npx is not on the PATH or does not run it; `noLintConfig` without a shared configuration above the documents; `binaryMissing`, `binaryOutdated`.'
        + FIRST_LOOK,
    tags: ['tomspecs', 'lint', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            files: { type: 'array', items: { type: 'string' }, description: 'The documents (`*.tomspecs.yaml`), workspace-relative or absolute. Or pass `release`.' },
            release: { type: 'string', description: 'A release, `<product>@<version>` (a version alone: the quest\'s only product): its own documents (`releases/<version>/documents/`).' },
            limit: { type: 'number', description: `Most findings and placeholders listed per document; the counts are always complete. Default ${SPEC_LINT_DEFAULT_LIMIT}.` },
            strict: { type: 'boolean', description: 'A placeholder left in a value fails the run (`passed: false`). Default false: placeholders are warnings.' },
            specRoot: { type: 'string', description: 'The spec root whose `checks/placeholders.yaml` adds markers and reviewed places. Default: the nearest folder holding `checks/` up to four levels above the first document.' },
        },
    },
    execute: async (input) => specLintImpl(input.release ? liveReleaseDeps() : liveDeps(), input),
};

export const SPEC_LINT_TOOLS: SharedToolDefinition<SpecLintInput>[] = [SPEC_LINT_TOOL];
