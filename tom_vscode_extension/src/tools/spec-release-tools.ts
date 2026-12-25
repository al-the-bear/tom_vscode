/**
 * The TomSpecs release tools (release_cycles 05a_rcy2): each wraps one bundled `tomspecs` release command
 * (`spec_release_cli.dart` in tom_specs_clitool) with `--json` and answers its result.
 *
 *   - tomAi_createReleaseFolder — `:spec-release-create`, a release folder created from its base release's folder
 *   - tomAi_specRoundEnd        — `:spec-round-end`, the round change report and the release change marks removed
 *   - tomAi_specDiff            — `:spec-diff`, two versions of a release's documents compared (read-only)
 *   - tomAi_releaseImpact       — the release's impact set, read; with `write`, `:spec-impact-set` writes it
 *   - tomAi_releaseReport       — `:spec-release-report`, the release's change report
 *
 * **Releases by name, never by path.** A release is `<product>@<version>`, or a version alone for the quest's only
 * product ({@link resolveRelease}): the product folder from the quest record (utils/questProducts.ts), the release
 * folder `<product folder>/releases/<version>/`, its release document `<product>.prm.tomspecs.yaml` (else the one
 * `*.prm.tomspecs.yaml` there). The tools pass the commands the paths; an agent never names a folder.
 *
 * **Before a command runs** the tool refuses what the folder record forbids: a writing tool on a released or
 * withdrawn release (`releaseClosed`), a round end in an initial development (`initialDevelopment`: no change marks
 * there), a change report before its base is released (`baseNotReleased`), and a document of the release dirty in
 * an editor (`dirtyInEditor`) or moved since the caller read it (`revisionConflict`). The commands write through
 * their own stage (a folder appears complete or not at all) and check the documents' revisions themselves
 * (`--expected-revision`, given the revisions the document store read); `dryRun` passes `--dry-run`, which answers
 * what would be written.
 *
 * The runner is replaceable in tests ({@link SpecReleaseDeps.runRelease}); the live one runs the bundled binary in
 * the product folder, so the commands that read git find its repository.
 */

import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml } from 'yaml';
import { SpecDocument, specReleaseOfPrm } from 'tom_som_typescript_runtime';

import type { SharedToolDefinition } from './shared-tool-registry';
import { FIRST_LOOK, PATH_PARAM_HINT, failure, json, liveDeps, resolveInput, toWorkspacePath, type SpecToolDeps } from './spec-tool-common';
import { currentStepFolder } from './spec-sync-tools';
import { liveProductToolsDeps } from './product-tools';
import { BinaryRunTimedOut, DartBinaryMissing, dartBinariesHelp, type BinaryRun } from '../services/dartBinariesStatus';
import { readSpecJsonRun, runSpecRelease, type SpecJsonRun, type SpecReleaseCommand } from '../services/spec-checks';
import { SPEC_COMMANDS } from '../services/tomspecsCalls';
import { readQuestProducts, PRODUCT_ID_PATTERN } from '../utils/questProducts';
import { RELEASES_FOLDER, productReleases } from '../utils/productFolder';
import { IR_DIR } from './codespecs-units';

// ---------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------

/** How a release command runs: `tomspecs :spec-<command> <args>` in `cwd`; replaceable in a test. */
export type SpecReleaseRunner = (command: SpecReleaseCommand, args: string[], cwd: string) => Promise<BinaryRun>;

/** Where releases are looked up: the Tom root (product folders are relative to it), `_ai/quests/`, the window's quest. */
export interface ReleaseContext {
    root: string;
    questsRoot: string;
    windowQuest?: string;
}

export interface SpecReleaseDeps extends SpecToolDeps {
    release: ReleaseContext;
    runRelease?: SpecReleaseRunner;
}

const runnerOf = (deps: SpecReleaseDeps): SpecReleaseRunner =>
    deps.runRelease ?? ((command, args, cwd) => runSpecRelease(command, args, { cwd }));

/** The live release context: the layout's root, the window's `_ai/quests/` and quest. */
export function liveReleaseContext(): ReleaseContext {
    return {
        root: liveProductToolsDeps.root() ?? '',
        questsRoot: liveProductToolsDeps.questsRoot() ?? '',
        windowQuest: liveProductToolsDeps.windowQuest(),
    };
}

/** The live deps of the release tools. */
export function liveReleaseDeps(): SpecReleaseDeps {
    return { ...liveDeps(), release: liveReleaseContext() };
}

// ---------------------------------------------------------------------------
// Releases by name
// ---------------------------------------------------------------------------

/** A refusal before anything ran. */
export class ReleaseInputError extends Error {
    constructor(readonly code: string, message: string, readonly extra: Record<string, unknown> = {}) { super(message); }
}

const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

/** The release part of a `PRM` as the tools need it. */
export interface ReleaseFacts {
    product: string | null;
    version: string | null;
    kind: string | null;
    status: string | null;
    base: string | null;
    tag: string | null;
    /** The release's line (`<major>.x`); null when the PRM names none. */
    line: string | null;
}

/** A product of the window's quest, with its folder. */
export interface ResolvedReleaseProduct {
    quest: string;
    product: string;
    /** The product folder (absolute): the spec root of its releases. */
    specRoot: string;
    /** `<specRoot>/releases`. */
    releasesDir: string;
}

/** A release that exists. */
export interface ResolvedRelease extends ResolvedReleaseProduct {
    version: string;
    /** `<specRoot>/releases/<version>` (absolute). */
    folder: string;
    /** Its release document (absolute). */
    prm: string;
    facts: ReleaseFacts;
}

/** `<product>@<version>` or a bare version; undefined when it is neither. */
export function parseReleaseRef(ref: string): { product?: string; version: string } | undefined {
    const text = String(ref ?? '').trim();
    const at = text.indexOf('@');
    const product = at >= 0 ? text.slice(0, at) : undefined;
    const version = at >= 0 ? text.slice(at + 1) : text;
    if (product !== undefined && !PRODUCT_ID_PATTERN.test(product)) { return undefined; }
    if (!VERSION_PATTERN.test(version)) { return undefined; }
    return { ...(product !== undefined ? { product } : {}), version };
}

/**
 * The product `product` of the window's quest (its only product when undefined), with its folder. Refusals:
 * `noQuest`, `unknownProduct`, `productAmbiguous` (a version alone in a quest with several products),
 * `noProduct`, `productWithoutFolder`.
 */
export function resolveReleaseProduct(ctx: ReleaseContext, product: string | undefined): ResolvedReleaseProduct {
    const quest = ctx.windowQuest;
    if (!quest || !ctx.questsRoot) {
        throw new ReleaseInputError('noQuest', 'This window has no quest: a release is looked up in the products of the window\'s quest.');
    }
    const products = readQuestProducts(ctx.questsRoot, quest);
    const ids = products.map((p) => p.id);
    let found = product !== undefined ? products.find((p) => p.id === product) : undefined;
    if (product !== undefined && !found) {
        throw new ReleaseInputError('unknownProduct', `Quest ${quest} has no product "${product}"${ids.length ? ` (its products: ${ids.join(', ')})` : ' (it has no products)'}.`, { products: ids });
    }
    if (product === undefined) {
        if (products.length === 0) { throw new ReleaseInputError('noProduct', `Quest ${quest} has no products: add one first (tomAi_createProduct).`); }
        if (products.length > 1) {
            throw new ReleaseInputError('productAmbiguous', `Quest ${quest} has several products (${ids.join(', ')}): name the release as <product>@<version>.`, { products: ids });
        }
        found = products[0];
    }
    if (!found!.folder) {
        throw new ReleaseInputError('productWithoutFolder', `Product ${found!.id} of quest ${quest} has no folder: set it first (tomAi_updateProduct).`);
    }
    const specRoot = path.resolve(ctx.root, found!.folder);
    return { quest, product: found!.id, specRoot, releasesDir: path.join(specRoot, RELEASES_FOLDER) };
}

/** The release document of a release folder: `<product>.prm.tomspecs.yaml`, else the one `*.prm.tomspecs.yaml`. */
export function releasePrmOf(folder: string, product: string): string | undefined {
    const own = path.join(folder, `${product}.prm.tomspecs.yaml`);
    if (fs.existsSync(own)) { return own; }
    let names: string[] = [];
    try { names = fs.readdirSync(folder).filter((n) => n.endsWith('.prm.tomspecs.yaml')); } catch { /* no folder: none */ }
    return names.length === 1 ? path.join(folder, names[0]) : undefined;
}

/** The release part of the `PRM` `prmAbs`, read through the document store (an editor's buffer when open). */
export function readReleaseFacts(deps: Pick<SpecToolDeps, 'store' | 'service'>, prmAbs: string): ReleaseFacts {
    const { text } = deps.store.readText(prmAbs);
    let release: ReturnType<typeof specReleaseOfPrm> = null;
    try {
        release = specReleaseOfPrm(deps.service.model, SpecDocument.fromYaml(text, deps.service.metaTree('PRM')));
    } catch (e) {
        throw new ReleaseInputError('prmInvalid', `${path.basename(prmAbs)} does not read as a release document: ${(e as Error).message}`);
    }
    if (!release) { throw new ReleaseInputError('prmInvalid', `${path.basename(prmAbs)} holds no release (PRM).`); }
    const r = release.release;
    return { product: r.product, version: r.version, kind: r.kind, status: r.status, base: r.base, tag: r.tag, line: r.line };
}

/** A release `<product>@<version>` (or a version) that exists, with its folder, `PRM` and release part. */
export function resolveRelease(deps: SpecReleaseDeps, ref: string): ResolvedRelease {
    const parsed = parseReleaseRef(ref);
    if (!parsed) {
        throw new ReleaseInputError('malformedRelease', `"${ref}" is no release: write <product>@<version> (e.g. tom_uam@1.2.0), or a version alone for the quest's only product.`);
    }
    const product = resolveReleaseProduct(deps.release, parsed.product);
    const folder = path.join(product.releasesDir, parsed.version);
    if (!fs.existsSync(folder)) {
        const releases = productReleases(product.specRoot);
        throw new ReleaseInputError('unknownRelease', `${product.product} has no release ${parsed.version}${releases.length ? ` (its releases: ${releases.join(', ')})` : ' (it has no releases yet)'}.`, { releases });
    }
    const prm = releasePrmOf(folder, product.product);
    if (!prm) { throw new ReleaseInputError('prmMissing', `The release ${product.product}@${parsed.version} has no release document ${product.product}.prm.tomspecs.yaml.`); }
    return { ...product, version: parsed.version, folder, prm, facts: readReleaseFacts(deps, prm) };
}

/** A released or withdrawn release is its record: a writing tool refuses it. */
export function refuseClosed(r: ResolvedRelease): void {
    if (r.facts.status === 'released' || r.facts.status === 'withdrawn') {
        throw new ReleaseInputError('releaseClosed', `${r.product}@${r.version} is ${r.facts.status}: its folder is the record and is not written.`, { status: r.facts.status });
    }
}

/** The release's documents (absolute): every `*.tomspecs.yaml` directly in its `documents/`, by name. */
export function releaseDocuments(r: Pick<ResolvedRelease, 'folder'>): string[] {
    const dir = path.join(r.folder, 'documents');
    if (!fs.existsSync(dir)) { return []; }
    return fs.readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.tomspecs.yaml'))
        .map((e) => path.join(dir, e.name))
        .sort((a, b) => a.localeCompare(b));
}

/** Refuse a file of `files` dirty in an editor. */
export function refuseDirty(deps: SpecToolDeps, files: readonly string[]): void {
    for (const f of files) {
        if (fs.existsSync(f) && deps.store.isDirty(f)) {
            throw new ReleaseInputError('dirtyInEditor', `${path.basename(f)} has unsaved changes in an editor. Save or revert it there first.`, { file: toWorkspacePath(deps, f) });
        }
    }
}

/** A path the caller gives inside the release folder (relative to it); refused outside it. */
function insideRelease(r: ResolvedRelease, rel: string, what: string): string {
    const abs = path.resolve(r.folder, rel);
    const back = path.relative(r.folder, abs);
    if (back.startsWith('..') || path.isAbsolute(back)) {
        throw new ReleaseInputError('usageError', `${what} ${rel} lies outside the release folder; give it relative to the release.`);
    }
    return abs;
}

// ---------------------------------------------------------------------------
// The answers
// ---------------------------------------------------------------------------

/** `value` with every absolute path inside the Tom root or the workspace given as a workspace path. */
export function workspacePaths(deps: SpecReleaseDeps, value: unknown): unknown {
    if (typeof value === 'string') {
        if (path.isAbsolute(value) && (value.startsWith(deps.wsRoot) || (deps.release.root && value.startsWith(deps.release.root)))) {
            return toWorkspacePath(deps, value);
        }
        return value;
    }
    if (Array.isArray(value)) { return value.map((v) => workspacePaths(deps, v)); }
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, workspacePaths(deps, v)]));
    }
    return value;
}

/** Run a release command and read its JSON (`--json` added). */
export async function runJson(deps: SpecReleaseDeps, command: SpecReleaseCommand, args: string[], cwd: string): Promise<SpecJsonRun> {
    return readSpecJsonRun(command, await runnerOf(deps)(command, [...args, '--json'], cwd));
}

/** The answer of a run: the command's JSON with workspace paths, or its failure. */
export function answerOf(deps: SpecReleaseDeps, run: SpecJsonRun, extra: Record<string, unknown>): string {
    const command = SPEC_COMMANDS[run.command] ?? run.command;
    const error = run.stderr.join('\n') || `tomspecs ${command} exited ${run.exitCode}`;
    switch (run.outcome) {
        case 'clean':
        case 'findings':
            return json({ ok: true, outcome: run.outcome, ...extra, result: workspacePaths(deps, run.json ?? {}) });
        case 'binaryOutdated':
            return json({ ok: false, outcome: run.outcome, code: 'binaryOutdated', error: `The bundled tomspecs does not know ${command} (built before it existed): rebuild the extension's binaries (./compile_and_install.sh) and reload the window.`, ...dartBinariesHelp() });
        case 'refused': {
            const r = (run.refused ?? {}) as Record<string, unknown>;
            return json({ ok: false, outcome: run.outcome, code: typeof r.code === 'string' ? r.code : 'refused', refusal: workspacePaths(deps, r), error: workspacePaths(deps, error), ...extra });
        }
        case 'usageError':
            return json({ ok: false, outcome: run.outcome, code: 'usageError', error: workspacePaths(deps, error), ...extra });
        default:
            return json({ ok: false, outcome: run.outcome, code: 'failed', exitCode: run.exitCode, error: workspacePaths(deps, error), ...extra });
    }
}

/** A thrown failure: a missing binary, a run past its time limit, a refusal before the run, or the store's. */
export function thrownFailure(e: unknown): string {
    if (e instanceof DartBinaryMissing) {
        return json({ ok: false, outcome: 'binaryMissing', code: 'binaryMissing', error: e.message, expected: e.expected, ...dartBinariesHelp() });
    }
    if (e instanceof BinaryRunTimedOut) {
        return json({ ok: false, outcome: 'timedOut', code: 'timedOut', error: e.message, timeoutMs: e.timeoutMs });
    }
    if (e instanceof ReleaseInputError) {
        return json({ ok: false, code: e.code, error: e.message, ...e.extra });
    }
    return failure(e);
}

const named = (r: ResolvedRelease | ResolvedReleaseProduct & { version: string }): string => `${r.product}@${r.version}`;

// ---------------------------------------------------------------------------
// tomAi_createReleaseFolder
// ---------------------------------------------------------------------------

export const RELEASE_KINDS = ['initial', 'emergency', 'patch', 'minor', 'major'] as const;

export interface CreateReleaseFolderInput {
    product?: string;
    version: string;
    kind: string;
    line?: string;
    base?: string;
    dryRun?: boolean;
}

export async function createReleaseFolderImpl(deps: SpecReleaseDeps, input: CreateReleaseFolderInput): Promise<string> {
    try {
        const version = String(input.version ?? '').trim();
        if (!VERSION_PATTERN.test(version)) { throw new ReleaseInputError('usageError', `"${input.version}" is no version (x.y.z).`); }
        if (!(RELEASE_KINDS as readonly string[]).includes(input.kind)) {
            throw new ReleaseInputError('usageError', `Unknown kind "${input.kind}": ${RELEASE_KINDS.join(', ')}.`);
        }
        const product = resolveReleaseProduct(deps.release, input.product?.trim() || undefined);
        const to = path.join(product.releasesDir, version);
        if (fs.existsSync(to)) {
            throw new ReleaseInputError('releaseExists', `${product.product}@${version} exists already (${toWorkspacePath(deps, to)}).`);
        }
        const args = ['--to', to];
        if (input.base?.trim()) {
            const base = resolveRelease(deps, `${product.product}@${input.base.trim()}`);
            args.push('--from', base.folder);
        } else if (input.kind !== 'initial') {
            throw new ReleaseInputError('usageError', `A ${input.kind} release needs its base release (\`base\`, a released version); only the initial development has none.`);
        }
        args.push('--releases', product.releasesDir, '--product', product.product, '--version', version, '--kind', input.kind);
        if (input.line?.trim()) { args.push('--line', input.line.trim()); }
        if (input.dryRun) { args.push('--dry-run'); }
        fs.mkdirSync(product.releasesDir, { recursive: true });
        const run = await runJson(deps, 'release-create', args, product.specRoot);
        return answerOf(deps, run, { release: `${product.product}@${version}`, folder: toWorkspacePath(deps, to), dryRun: input.dryRun === true });
    } catch (e) {
        return thrownFailure(e);
    }
}

// ---------------------------------------------------------------------------
// tomAi_specRoundEnd
// ---------------------------------------------------------------------------

export interface SpecRoundEndInput {
    release: string;
    fromCommit: string;
    reportOnly?: boolean;
    stepFolder?: string;
    expectedRevisions?: Record<string, string>;
    dryRun?: boolean;
}

/** The folders of a release folder that are no phase folder (they hold no step folders). */
const NOT_PHASE = new Set(['documents', 'checks', 'impact', 'change_report', 'sync', 'generated-doc', IR_DIR]);

/**
 * The release's current step folder: the last step folder ({@link currentStepFolder}) of the last phase folder (in
 * name order, the process order) that has one; undefined when none has.
 */
export function releaseCurrentStepFolder(folder: string): string | undefined {
    if (!fs.existsSync(folder)) { return undefined; }
    const phases = fs.readdirSync(folder, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !NOT_PHASE.has(e.name))
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b, 'en'));
    for (let i = phases.length - 1; i >= 0; i--) {
        const step = currentStepFolder(path.join(folder, phases[i]));
        if (step) { return step; }
    }
    return undefined;
}

export async function specRoundEndImpl(deps: SpecReleaseDeps, input: SpecRoundEndInput): Promise<string> {
    try {
        const r = resolveRelease(deps, input.release);
        refuseClosed(r);
        if (r.facts.kind === 'initial') {
            throw new ReleaseInputError('initialDevelopment', `${named(r)} is the initial development: it has no release change marks, so no round ends there.`);
        }
        const fromCommit = String(input.fromCommit ?? '').trim();
        if (!fromCommit) { throw new ReleaseInputError('usageError', 'Give `fromCommit`, the commit the round started at.'); }
        const out = input.stepFolder?.trim() ? insideRelease(r, input.stepFolder.trim(), 'The step folder') : releaseCurrentStepFolder(r.folder);
        if (!out) {
            throw new ReleaseInputError('noStepFolder', `${named(r)} has no step folder to write the round report into: give \`stepFolder\` (relative to the release folder).`);
        }
        const documents = releaseDocuments(r);
        refuseDirty(deps, [...documents, r.prm]);
        // The revisions as the store reads them: the command refuses a document that moved since.
        const expected = input.expectedRevisions ?? {};
        const args = ['--release', r.folder, '--from-commit', fromCommit, '--out', out, '--prm', r.prm];
        for (const abs of documents) {
            const revision = deps.store.readText(abs).revision;
            const given = expected[toWorkspacePath(deps, abs)] ?? expected[path.basename(abs)];
            if (given !== undefined && given !== revision) {
                throw new ReleaseInputError('revisionConflict', `${path.basename(abs)} is at revision ${revision.slice(0, 12)}, not the expected ${given.slice(0, 12)}. Read it again.`, { file: toWorkspacePath(deps, abs), revision });
            }
            args.push('--expected-revision', `${path.basename(abs)}=${revision}`);
        }
        if (input.reportOnly) { args.push('--report-only'); }
        if (input.dryRun) { args.push('--dry-run'); }
        const run = await runJson(deps, 'round-end', args, r.specRoot);
        return answerOf(deps, run, { release: named(r), stepFolder: toWorkspacePath(deps, out), dryRun: input.dryRun === true });
    } catch (e) {
        return thrownFailure(e);
    }
}

// ---------------------------------------------------------------------------
// tomAi_specDiff
// ---------------------------------------------------------------------------

/** One side of a diff: a release's documents in the working tree, at the end commit of a round, or at a git ref. */
export interface SpecDiffSide {
    release: string;
    round?: string | number;
    ref?: string;
}

export interface SpecDiffInput {
    from: SpecDiffSide;
    to: SpecDiffSide;
    path?: string;
    marks?: 'accept' | 'reject' | 'keep';
}

/** A round report of a release: its round and the commit it ended at. */
export interface RoundReport {
    file: string;
    round: string;
    toCommit: string;
}

/** The round reports below a release folder (`*.change-report.md` of kind round), by file path. */
export function roundReportsOf(folder: string): RoundReport[] {
    const out: RoundReport[] = [];
    const walk = (dir: string): void => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const abs = path.join(dir, e.name);
            if (e.isDirectory() && !e.name.startsWith('.')) { walk(abs); continue; }
            if (!e.isFile() || !e.name.endsWith('.change-report.md')) { continue; }
            const head = fs.readFileSync(abs, 'utf8').split('\n').slice(0, 40);
            const field = (name: string): string | undefined => head.map((l) => new RegExp(`^${name}: (.*)$`).exec(l)?.[1]?.trim()).find((v) => v);
            if (field('Kind') !== 'round') { continue; }
            const round = field('Round');
            const toCommit = field('ToCommit');
            if (round && toCommit) { out.push({ file: abs, round, toCommit }); }
        }
    };
    if (fs.existsSync(folder)) { walk(folder); }
    return out.sort((a, b) => a.file.localeCompare(b.file));
}

/** A round as the reports name it: `round-<n>` (a number is written so). */
const roundName = (round: string | number): string => (/^\d+$/.test(String(round).trim()) ? `round-${String(round).trim()}` : String(round).trim());

export async function specDiffImpl(deps: SpecReleaseDeps, input: SpecDiffInput): Promise<string> {
    try {
        if (!input.from?.release || !input.to?.release) { throw new ReleaseInputError('usageError', 'Give `from` and `to`, each `{release, round?, ref?}`.'); }
        let repo: string | undefined;
        const side = (s: SpecDiffSide, flag: 'from' | 'to'): string[] => {
            if (s.round !== undefined && s.ref !== undefined) { throw new ReleaseInputError('usageError', `\`${flag}\`: give \`round\` or \`ref\`, not both.`); }
            const r = resolveRelease(deps, s.release);
            const documents = path.join(r.folder, 'documents');
            let ref = s.ref?.trim();
            if (s.round !== undefined) {
                const reports = roundReportsOf(r.folder);
                const want = roundName(s.round);
                const report = reports.filter((x) => x.round === want).pop();
                if (!report) {
                    throw new ReleaseInputError('unknownRound', `${named(r)} has no round report of ${want}${reports.length ? ` (its rounds: ${reports.map((x) => x.round).join(', ')})` : ' (no round has ended yet)'}.`, { rounds: reports.map((x) => x.round) });
                }
                ref = report.toCommit;
            }
            if (!ref) { return [`--${flag}`, documents]; }
            // A ref's path is relative to the product folder, in its repository: both sides read there.
            if (repo !== undefined && repo !== r.specRoot) { throw new ReleaseInputError('usageError', 'Both sides at a git version must be releases of one product.'); }
            repo = r.specRoot;
            return [`--${flag}-ref`, `${ref}:${path.relative(r.specRoot, documents).split(path.sep).join('/')}`];
        };
        const args = [...side(input.from, 'from'), ...side(input.to, 'to')];
        if (repo) { args.push('--repo', repo); }
        if (input.path?.trim()) { args.push('--path', input.path.trim()); }
        if (input.marks) {
            if (!['accept', 'reject', 'keep'].includes(input.marks)) { throw new ReleaseInputError('usageError', `Unknown marks "${input.marks}": accept, reject or keep.`); }
            args.push('--marks', input.marks);
        }
        const cwd = repo ?? resolveRelease(deps, input.to.release).specRoot;
        const run = await runJson(deps, 'diff', args, cwd);
        // Exit 0: the sides are equal; 1: they differ.
        return answerOf(deps, run, run.outcome === 'clean' || run.outcome === 'findings' ? { equal: run.outcome === 'clean' } : {});
    } catch (e) {
        return thrownFailure(e);
    }
}

// ---------------------------------------------------------------------------
// tomAi_releaseImpact
// ---------------------------------------------------------------------------

/** The files of a release's `impact/` folder (TD-21: the verdicts per subtree, the evaluation generated from them). */
export const IMPACT_FILES = {
    walk: 'impact/walk.json',
    verdicts: 'impact/verdicts.yaml',
    set: 'impact/impact_set.yaml',
    evaluation: 'impact/evaluation.md',
    backlinks: 'impact/backlinks.json',
    // Phase 5 writes the test mapping with the phase's quality record;
    // a new release folder carries its base's.
    testsMap: 'quality/tests_map.yaml',
} as const;

/** A release's CodeSpecs extracts and IR, where it has reached Phase 4. */
export const RELEASE_EXTRACTS = 'generated-doc/codespecs_extracts';
export const RELEASE_IR = IR_DIR;

/** Folder arguments: a list, or one path. */
const folders = (v: string[] | string | undefined): string[] =>
    (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).map((s) => s.trim()).filter(Boolean);

export interface ReleaseImpactInput {
    release: string;
    write?: boolean;
    rewalk?: boolean;
    code?: string[] | string;
    tests?: string[] | string;
    dryRun?: boolean;
}

export async function releaseImpactImpl(deps: SpecReleaseDeps, input: ReleaseImpactInput): Promise<string> {
    try {
        const r = resolveRelease(deps, input.release);
        const at = (rel: string): string => path.join(r.folder, rel);
        const setFile = at(IMPACT_FILES.set);
        if (!input.write) {
            if (!fs.existsSync(setFile)) {
                return json({ ok: true, release: named(r), exists: false, file: toWorkspacePath(deps, setFile), hint: 'No impact set yet: write it with `write: true` once impact/verdicts.yaml holds the verdicts.' });
            }
            const { text, revision } = deps.store.readText(setFile);
            let set: unknown;
            try { set = parseYaml(text); } catch (e) {
                throw new ReleaseInputError('impactSetUnreadable', `${IMPACT_FILES.set} does not read as YAML: ${(e as Error).message}`);
            }
            return json({ ok: true, release: named(r), exists: true, file: toWorkspacePath(deps, setFile), revision, impactSet: set });
        }
        refuseClosed(r);
        const verdicts = at(IMPACT_FILES.verdicts);
        if (!fs.existsSync(verdicts)) {
            throw new ReleaseInputError('verdictsMissing', `${named(r)} has no ${IMPACT_FILES.verdicts}: the change analyst's verdicts per subtree come first.`);
        }
        const documents = path.join(r.folder, 'documents');
        refuseDirty(deps, [...releaseDocuments(r), r.prm, verdicts, setFile]);
        const walk = at(IMPACT_FILES.walk);
        let walkWritten = false;
        const code = folders(input.code);
        const tests = folders(input.tests);
        if (!fs.existsSync(walk) || input.rewalk || code.length > 0 || tests.length > 0) {
            // The walk of the release's own documents, as the impact set reads it (`:spec-impact-walk --json`),
            // with the code and test folders of the base release's tag for the level it reports.
            fs.mkdirSync(path.dirname(walk), { recursive: true });
            const walkArgs = ['--documents', documents, '--json', '--out', walk];
            for (const d of code) { walkArgs.push('--code', resolveInput(deps, d)); }
            for (const d of tests) { walkArgs.push('--tests', resolveInput(deps, d)); }
            const walkRun = await runnerOf(deps)('impact-walk', walkArgs, r.specRoot);
            if (walkRun.exitCode !== 0 || !fs.existsSync(walk)) {
                return answerOf(deps, readSpecJsonRun('impact-walk', walkRun), { release: named(r) });
            }
            walkWritten = true;
        }
        const args = ['--walk', walk, '--verdicts', verdicts, '--documents', documents, '--out', setFile, '--evaluation', at(IMPACT_FILES.evaluation), '--prm', r.prm];
        if (fs.existsSync(at(RELEASE_EXTRACTS))) { args.push('--extracts', at(RELEASE_EXTRACTS)); }
        if (fs.existsSync(at(IMPACT_FILES.backlinks))) { args.push('--backlinks', at(IMPACT_FILES.backlinks)); }
        if (fs.existsSync(at(IMPACT_FILES.testsMap))) { args.push('--tests-map', at(IMPACT_FILES.testsMap)); }
        if (input.dryRun) { args.push('--dry-run'); }
        const run = await runJson(deps, 'impact-set', args, r.specRoot);
        return answerOf(deps, run, { release: named(r), file: toWorkspacePath(deps, setFile), walkWritten, dryRun: input.dryRun === true });
    } catch (e) {
        return thrownFailure(e);
    }
}

// ---------------------------------------------------------------------------
// tomAi_releaseReport
// ---------------------------------------------------------------------------

export interface ReleaseReportInput {
    release: string;
    code?: string[] | string;
    tests?: string[] | string;
    ir?: boolean;
    overwrite?: boolean;
    dryRun?: boolean;
}

export async function releaseReportImpl(deps: SpecReleaseDeps, input: ReleaseReportInput): Promise<string> {
    try {
        const r = resolveRelease(deps, input.release);
        refuseClosed(r);
        const out = path.join(r.folder, 'change_report');
        const args = ['--release', r.folder];
        const initial = r.facts.kind === 'initial' || !r.facts.base;
        if (initial) {
            args.push('--from-empty');
        } else {
            const base = resolveRelease(deps, `${r.product}@${r.facts.base}`);
            if (base.facts.status !== 'released') {
                throw new ReleaseInputError('baseNotReleased', `The base ${named(base)} is ${base.facts.status ?? 'without a status'}, not released: the change report is written once the base is released.`, { base: named(base), status: base.facts.status });
            }
            args.push('--base', base.folder);
            if (base.facts.tag) { args.push('--base-ref', base.facts.tag); }
        }
        args.push('--out', out, '--prm', r.prm);
        if (fs.existsSync(path.join(r.folder, RELEASE_EXTRACTS))) { args.push('--extracts', path.join(r.folder, RELEASE_EXTRACTS)); }
        const ir = path.join(r.folder, RELEASE_IR);
        if (input.ir ?? fs.existsSync(ir)) {
            if (!fs.existsSync(ir)) { throw new ReleaseInputError('usageError', `${named(r)} has no ${RELEASE_IR}/ folder.`); }
            args.push('--ir', ir);
        }
        for (const d of folders(input.code)) { args.push('--code', resolveInput(deps, d)); }
        for (const d of folders(input.tests)) { args.push('--tests', resolveInput(deps, d)); }
        refuseDirty(deps, [r.prm]);
        if (input.overwrite) { args.push('--overwrite'); }
        if (input.dryRun) { args.push('--dry-run'); }
        const run = await runJson(deps, 'release-report', args, r.specRoot);
        return answerOf(deps, run, { release: named(r), folder: toWorkspacePath(deps, out), dryRun: input.dryRun === true });
    } catch (e) {
        return thrownFailure(e);
    }
}

// ---------------------------------------------------------------------------
// The tool definitions
// ---------------------------------------------------------------------------

const TAGS = ['tomspecs', 'tom-ai-chat'];
const RELEASE_PARAM = {
    type: 'string',
    description: 'The release, `<product>@<version>` (e.g. `tom_uam@1.2.0`); a version alone names the window quest\'s only product. Never a folder.',
};
const BY_NAME =
    ' A release is `<product>@<version>` (a version alone: the quest\'s only product), never a folder; the convention and its refusals (`productAmbiguous`, `unknownRelease`, …): doc/llm_tools.md § 4.23c.';
const RUNS =
    ' Answers the command\'s JSON as `result`, its paths as workspace paths; the command\'s refusal `{ok: false, code, refusal}`; `binaryMissing`, `binaryOutdated`, `usageError`, `timedOut`, `failed`.';
const DRY_RUN = { type: 'boolean', description: 'Show what would be written, write nothing (`--dry-run`). Default false.' };

export const CREATE_RELEASE_FOLDER_TOOL: SharedToolDefinition<CreateReleaseFolderInput> = {
    name: 'tomAi_createReleaseFolder',
    displayName: 'TomSpecs: Create Release Folder',
    description:
        'Create a release folder `<product folder>/releases/<version>/` from its base release\'s folder (tomspecs :spec-release-create): the documents copied with heading change ids stripped, the open state carried over, the new `PRM`; or the initial development\'s folder (`kind: initial`, no `base`). The folder appears complete or not at all. `product` (default the quest\'s only product), `version`, `kind` (initial, emergency, patch, minor, major), `line` (default `<major>.x`), `base` (a released version). Refused: `releaseExists`, a base that does not exist (`unknownRelease`), and what the command refuses (a base not released, a version taken or not above the base, a release in work on the line).'
        + RUNS,
    tags: TAGS,
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        properties: {
            product: { type: 'string', description: 'The product id of the window\'s quest; default its only product.' },
            version: { type: 'string', description: 'The new release\'s version, x.y.z.' },
            kind: { type: 'string', enum: [...RELEASE_KINDS], description: 'The release kind.' },
            line: { type: 'string', description: 'The release line; default `<major>.x`.' },
            base: { type: 'string', description: 'The base release\'s version (released); absent only for the initial development.' },
            dryRun: DRY_RUN,
        },
        required: ['version', 'kind'],
    },
    execute: async (input) => createReleaseFolderImpl(liveReleaseDeps(), input),
};

export const SPEC_ROUND_END_TOOL: SharedToolDefinition<SpecRoundEndInput> = {
    name: 'tomAi_specRoundEnd',
    displayName: 'TomSpecs: Round End',
    description:
        'End a review round of a release (tomspecs :spec-round-end): the round change report `<round>.change-report.md` written into the step folder, then the release change marks removed from the release\'s documents (`reportOnly`: the report only). `fromCommit` is the commit the round started at (read through git show). `stepFolder` (relative to the release folder) defaults to its current step folder. The documents\' revisions go as `--expected-revision`; `expectedRevisions` refuses one that moved since you read it. Refused: `releaseClosed` (released or withdrawn), `initialDevelopment` (no change marks there), `noStepFolder`, `dirtyInEditor`, `revisionConflict`.'
        + BY_NAME + RUNS + FIRST_LOOK,
    tags: TAGS,
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        properties: {
            release: RELEASE_PARAM,
            fromCommit: { type: 'string', description: 'The commit the round started at.' },
            reportOnly: { type: 'boolean', description: 'Write the report and remove no mark. Default false.' },
            stepFolder: { type: 'string', description: 'The review\'s step folder, relative to the release folder. Default the release\'s current step folder.' },
            expectedRevisions: { type: 'object', additionalProperties: { type: 'string' }, description: '`{file: revision}` of documents as you read them (workspace path or file name); one that moved since is refused.' },
            dryRun: DRY_RUN,
        },
        required: ['release', 'fromCommit'],
    },
    execute: async (input) => specRoundEndImpl(liveReleaseDeps(), input),
};

const DIFF_SIDE = {
    type: 'object',
    properties: {
        release: RELEASE_PARAM,
        round: { type: 'string', description: 'The release\'s documents at the end commit of this round\'s report (`round-<n>`, or the number).' },
        ref: { type: 'string', description: 'The release\'s documents at this git ref (a commit, a tag).' },
    },
    required: ['release'],
};

export const SPEC_DIFF_TOOL: SharedToolDefinition<SpecDiffInput> = {
    name: 'tomAi_specDiff',
    displayName: 'TomSpecs: Diff',
    description:
        'Compare two versions of a release\'s documents (tomspecs :spec-diff), read-only: each side `{release, round?, ref?}` — the documents in the working tree, at the end commit of one of the release\'s round reports (`round`), or at a git ref (`ref`, read through git, never a checkout). `path` keeps the changes at or below a document path; `marks` (accept — default, the clean state —, reject, keep) says how inline marks are read. Answers `equal` and the command\'s changes as `result`. Refused: `unknownRound` (with `rounds`), a side with both `round` and `ref`, two sides at git versions of different products.'
        + BY_NAME + RUNS + FIRST_LOOK,
    tags: TAGS,
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            from: { ...DIFF_SIDE, description: 'The earlier side.' },
            to: { ...DIFF_SIDE, description: 'The later side.' },
            path: { type: 'string', description: `Only the changes at or below this document path. ${PATH_PARAM_HINT}` },
            marks: { type: 'string', enum: ['accept', 'reject', 'keep'], description: 'How inline marks are read before comparing. Default accept.' },
        },
        required: ['from', 'to'],
    },
    execute: async (input) => specDiffImpl(liveReleaseDeps(), input),
};

export const RELEASE_IMPACT_TOOL: SharedToolDefinition<ReleaseImpactInput> = {
    name: 'tomAi_releaseImpact',
    displayName: 'TomSpecs: Release Impact',
    description:
        'A release\'s impact set: without `write`, `impact/impact_set.yaml` read (`exists: false` before it is written). With `write`, tomspecs :spec-impact-set writes it from the release\'s `impact/walk.json` (the walk of its documents; written first by :spec-impact-walk when missing, or again with `rewalk` or with `code` / `tests`, the code and test folders at the base release\'s tag) and `impact/verdicts.yaml` (the verdicts per subtree), with the generated part of `impact/evaluation.md` (the one evaluation file: the change analyst\'s evaluation below it is kept) and the `PRM`\'s impact set reference; the extracts (`generated-doc/codespecs_extracts`), `impact/backlinks.json` and `quality/tests_map.yaml` are passed when they exist. Refused on write: `releaseClosed`, `verdictsMissing`, `dirtyInEditor`; the command\'s `missingVerdict` / `walkMismatch` findings write nothing.'
        + BY_NAME + RUNS,
    tags: TAGS,
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        properties: {
            release: RELEASE_PARAM,
            write: { type: 'boolean', description: 'Write the impact set (default false: read it).' },
            rewalk: { type: 'boolean', description: 'With `write`: write impact/walk.json again from the release\'s documents first. Default false (only when missing).' },
            code: { type: 'array', items: { type: 'string' }, description: 'With `write`: the product\'s code folders at the base release\'s tag (workspace paths, e.g. a worktree of the tag), passed to the walk; the walk is written again.' },
            tests: { type: 'array', items: { type: 'string' }, description: 'With `write`: the product\'s test folders at the base release\'s tag, passed to the walk; the walk is written again.' },
            dryRun: DRY_RUN,
        },
        required: ['release'],
    },
    execute: async (input) => releaseImpactImpl(liveReleaseDeps(), input),
};

export const RELEASE_REPORT_TOOL: SharedToolDefinition<ReleaseReportInput> = {
    name: 'tomAi_releaseReport',
    displayName: 'TomSpecs: Release Report',
    description:
        'Write a release\'s change report into its `change_report/` (tomspecs :spec-release-report): its round reports in order, the base-to-release report, the completeness check and the generated artefacts\' changes. The base is the release\'s base release (its folder, and its tag as `--base-ref`); the initial development is compared against nothing. The release\'s extracts and IR folder are passed when they exist (`ir: false` leaves the IR out); `code` / `tests` add code and test folders (workspace paths). `overwrite` replaces an existing report. Refused: `releaseClosed`, `baseNotReleased`, `dirtyInEditor`, and the command\'s `outNotEmpty` without `overwrite`.'
        + BY_NAME + RUNS,
    tags: TAGS,
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        properties: {
            release: RELEASE_PARAM,
            code: { type: 'array', items: { type: 'string' }, description: 'Code folders (workspace paths), rendered as the git diff since the base.' },
            tests: { type: 'array', items: { type: 'string' }, description: 'Test folders (workspace paths), rendered as the git diff since the base.' },
            ir: { type: 'boolean', description: 'Pass the release\'s IR folder (default: when it exists).' },
            overwrite: { type: 'boolean', description: 'Replace an existing change_report/. Default false.' },
            dryRun: DRY_RUN,
        },
        required: ['release'],
    },
    execute: async (input) => releaseReportImpl(liveReleaseDeps(), input),
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const SPEC_RELEASE_TOOLS: SharedToolDefinition<any>[] = [
    CREATE_RELEASE_FOLDER_TOOL,
    SPEC_ROUND_END_TOOL,
    SPEC_DIFF_TOOL,
    RELEASE_IMPACT_TOOL,
    RELEASE_REPORT_TOOL,
];
