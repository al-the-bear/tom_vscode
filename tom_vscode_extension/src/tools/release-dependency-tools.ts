/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention -- the live ports load on use; the todo schema's YAML keys (snake_case) */
/**
 * The dependency tools of a release (release_cycles 09a_rcy1), on the bundled `tomspecs :spec-dep-update` and
 * services/dependencyPlanApply.ts:
 *
 *   - tomAi_addDependencyChange   — one entry written into the `PRM`'s dependency changes (`DEPCH`) with the next
 *                                   `DEP-<n>`, then filed at once; or, with `existing`, the provider's todos that
 *                                   already do the work recorded for it (their `source` set, `--applied`)
 *   - tomAi_fileDependencyChanges — the plan's `create` and `place` applied for the named (or every unfiled) entries,
 *                                   then `--applied`
 *   - tomAi_syncDependencies      — the whole update (file, back-sync, check, writes) and its plan applied; the
 *                                   findings and the proposals answered, with `askProposals` each proposal put to the
 *                                   user (services/dependencyProposals.ts)
 *
 * Each takes a release `<product>@<version>` (spec-release-tools.ts resolveRelease: the `PRM` in
 * `<spec-root>/releases/<version>/`, its Blueprint `documents/*.sbp.tomspecs.yaml` and integration specification
 * `documents/*.iis.tomspecs.yaml` when there) and passes `--quests-root` (the workspace's `_ai/quests`) and the
 * product's quest as `--owner-quest`. The plan and the applied record are scratch files beside the `PRM`, removed
 * after the run.
 */

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { SpecChangeContext, SpecChangeMode, SpecChangeWriter, alignExtract, embedded, specChangeMode, specReleaseOfPrm, yamlDecode, type SomMetaTree, type SpecDocument as SpecDocumentType, type SpecModel, type SpecRelease } from 'tom_som_typescript_runtime';

import type { SharedToolDefinition } from './shared-tool-registry';
import { CHANGE_ITEMS_PARAM, changeItemsFor } from './spec-release-marks';
import { failure, json, loadDocument, memberAuthorFor, toWorkspacePath } from './spec-tool-common';
import {
    ReleaseInputError, liveReleaseDeps, releaseDocuments, resolveRelease, workspacePaths,
    type ResolvedRelease, type SpecReleaseDeps,
} from './spec-release-tools';
import { BinaryRunTimedOut, DartBinaryMissing, dartBinariesHelp } from '../services/dartBinariesStatus';
import { readSpecJsonRun, runSpecRelease, type SpecJsonRun } from '../services/spec-checks';
import {
    applyDependencyPlan, depPlanProblem, type DepApplyPart, type DepApplyResult, type DepPlan, type DependencyApplyPorts,
} from '../services/dependencyPlanApply';
import { parseProposal, resolveProposals, type DependencyProposal, type ProposalPorts } from '../services/dependencyProposals';

// ---------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------

export interface DependencyToolDeps extends SpecReleaseDeps {
    /** How a plan is applied on the todo side; the live one writes through the todo writers. */
    apply: DependencyApplyPorts;
    /** How the proposals are put to the user (`askProposals`); `rerun` runs the update again. Absent: they are only answered. */
    proposals?: (r: ResolvedRelease, rerun: () => Promise<string>) => ProposalPorts;
}

/** A provider kind's form (tom_specs_release_cycles.md, the dependency changes). */
export const FORM_OF_KIND: Readonly<Record<string, string>> = {
    internalTomSpecs: 'candidate',
    internalOther: 'change',
    openSource: 'fork',
    externalInfluenceable: 'negotiation',
    externalProduct: 'product',
};
export const DEPENDENCY_FORMS = ['change', 'candidate', 'negotiation', 'fork', 'product'] as const;

const PHASE = /^phase[1-8]$/;
const CHANGE_ITEM = /^CHI-ITEM-[1-9]\d*$/;

/** A release that is not released or withdrawn: its `PRM` is written. */
function refuseClosed(r: ResolvedRelease): void {
    if (r.facts.status === 'released' || r.facts.status === 'withdrawn') {
        throw new ReleaseInputError('releaseClosed', `${r.product}@${r.version} is ${r.facts.status}: its folder is the record and is not written.`, { status: r.facts.status });
    }
}

/** The release's document of `kind` (`sbp`, `iis`) in its `documents/`, else undefined. */
export function releaseDocument(r: ResolvedRelease, kind: string): string | undefined {
    return releaseDocuments(r).find((f) => path.basename(f).endsWith(`.${kind}.tomspecs.yaml`));
}

/** The product's other open `PRM`s (planned or in work), for `--prm-set`. */
export function openPrmSet(deps: SpecReleaseDeps, r: ResolvedRelease): string[] {
    let versions: string[] = [];
    try { versions = fs.readdirSync(r.releasesDir).filter((v) => v !== r.version); } catch { return []; }
    const out: string[] = [];
    for (const v of versions) {
        try {
            const other = resolveRelease(deps, `${r.product}@${v}`);
            if (other.facts.status === 'planned' || other.facts.status === 'inWork') { out.push(other.prm); }
        } catch { /* not a release folder */ }
    }
    return out;
}

/** The arguments every run passes: the release's documents, the quests and the Tom root. */
function depUpdateArgs(deps: SpecReleaseDeps, r: ResolvedRelease): string[] {
    const blueprint = releaseDocument(r, 'sbp');
    const integration = releaseDocument(r, 'iis');
    return [
        '--prm', r.prm, '--quests-root', deps.release.questsRoot, '--owner-quest', r.quest, '--root', deps.release.root,
        ...(blueprint ? ['--blueprint', blueprint] : []),
        ...(integration ? ['--integration', integration] : []),
        ...openPrmSet(deps, r).flatMap((p) => ['--prm-set', p]),
    ];
}

/** One `:spec-dep-update` run (`--json`): the plan from its answer, or a refusal. */
async function runDepUpdate(deps: SpecReleaseDeps, r: ResolvedRelease, opts: { applied?: DepApplyResult['applied']; dryRun?: boolean }): Promise<{ run: SpecJsonRun; plan?: DepPlan }> {
    const stamp = `${process.pid}-${Date.now()}`;
    const planFile = path.join(r.folder, `.dep-update-plan-${stamp}.json`);
    const appliedFile = path.join(r.folder, `.dep-update-applied-${stamp}.json`);
    try {
        if (opts.applied) { fs.writeFileSync(appliedFile, JSON.stringify(opts.applied, null, 2)); }
        const args = [...depUpdateArgs(deps, r), ...(opts.applied ? ['--applied', appliedFile] : ['--plan-out', planFile]), ...(opts.dryRun ? ['--dry-run'] : []), '--json'];
        const runner = deps.runRelease ?? ((command, a, cwd) => runSpecRelease(command, a, { cwd }));
        const run = readSpecJsonRun('dep-update', await runner('dep-update', args, r.specRoot));
        let plan = (run.json?.plan as DepPlan | undefined);
        if (!plan && fs.existsSync(planFile)) { plan = JSON.parse(fs.readFileSync(planFile, 'utf8')) as DepPlan; }
        return { run, ...(plan ? { plan } : {}) };
    } finally {
        fs.rmSync(planFile, { force: true });
        fs.rmSync(appliedFile, { force: true });
    }
}

/** The failure of a run that answered no plan. */
function runFailure(deps: SpecReleaseDeps, run: SpecJsonRun, extra: Record<string, unknown>): string {
    const error = run.stderr.join('\n') || `tomspecs :spec-dep-update exited ${run.exitCode}`;
    if (run.outcome === 'binaryOutdated') {
        return json({ ok: false, code: 'binaryOutdated', error: 'The bundled tomspecs does not know :spec-dep-update (built before it existed): rebuild the extension\'s binaries (./compile_and_install.sh) and reload the window.', ...dartBinariesHelp(), ...extra });
    }
    if (run.outcome === 'refused') {
        const r = (run.refused ?? {}) as Record<string, unknown>;
        return json({ ok: false, code: typeof r.code === 'string' ? r.code : 'refused', refusal: workspacePaths(deps, r), error: workspacePaths(deps, error), ...extra });
    }
    return json({ ok: false, code: run.outcome === 'usageError' ? 'usageError' : 'failed', exitCode: run.exitCode, error: workspacePaths(deps, error), ...extra });
}

/** A thrown failure: a missing binary, a run past its time limit, a refusal before the run. */
function thrownFailure(e: unknown): string {
    if (e instanceof DartBinaryMissing) { return json({ ok: false, code: 'binaryMissing', error: e.message, expected: e.expected, ...dartBinariesHelp() }); }
    if (e instanceof BinaryRunTimedOut) { return json({ ok: false, code: 'timedOut', error: e.message, timeoutMs: e.timeoutMs }); }
    if (e instanceof ReleaseInputError) { return json({ ok: false, code: e.code, error: e.message, ...e.extra }); }
    return failure(e);
}

/**
 * Plan, apply `parts` (for `entries`, or every entry), hand the created todos back with `--applied`: the answer's
 * common part. `dryRun` answers the plan and applies nothing.
 */
async function planAndApply(deps: DependencyToolDeps, r: ResolvedRelease, parts: DepApplyPart[], opts: { entries?: string[]; dryRun?: boolean }): Promise<{ answer?: string; body?: Record<string, unknown>; final?: DepPlan }> {
    const release = `${r.product}@${r.version}`;
    const first = await runDepUpdate(deps, r, { dryRun: opts.dryRun });
    if (!first.plan) { return { answer: runFailure(deps, first.run, { release }) }; }
    const problem = depPlanProblem(first.plan);
    if (problem) { return { answer: json({ ok: false, code: 'planInvalid', error: `tomspecs :spec-dep-update answered a plan this extension cannot apply: ${problem}.`, release }) }; }
    const unknown = (opts.entries ?? []).filter((e) => !/^DEP-[1-9]\d*$/.test(e));
    if (unknown.length) { return { answer: json({ ok: false, code: 'usageError', error: `${unknown.join(', ')} ${unknown.length === 1 ? 'is no entry' : 'are no entries'}: DEP-<n>.`, release }) }; }
    if (opts.dryRun) {
        return { body: { release, dryRun: true, plan: workspacePaths(deps, first.plan) }, final: first.plan };
    }
    const applied = await applyDependencyPlan(deps.apply, first.plan, { parts, ...(opts.entries ? { entries: opts.entries } : {}) });
    let final = first.plan;
    let handedBack: Record<string, unknown> = {};
    if (applied.applied.created.length) {
        const second = await runDepUpdate(deps, r, { applied: applied.applied });
        if (second.plan) { final = second.plan; } else {
            handedBack = { appliedError: JSON.parse(runFailure(deps, second.run, {})) as unknown, appliedRecord: applied.applied };
        }
    }
    const failed = applied.entries.filter((e) => !e.ok);
    return {
        final,
        body: {
            release,
            entries: applied.entries,
            created: applied.applied.created,
            ...(applied.notes.length ? { notes: applied.notes } : {}),
            ...(failed.length ? { failed: failed.map((f) => ({ entry: f.entry, error: f.error, rolledBack: f.rolledBack })) } : {}),
            prmWrites: final.prmWrites,
            ...handedBack,
        },
    };
}

// ---------------------------------------------------------------------------
// tomAi_fileDependencyChanges
// ---------------------------------------------------------------------------

export interface FileDependencyChangesInput {
    release: string;
    /** Only these entries (`DEP-<n>`); default every unfiled one. */
    entries?: string[];
    dryRun?: boolean;
}

export async function fileDependencyChangesImpl(deps: DependencyToolDeps, input: FileDependencyChangesInput): Promise<string> {
    try {
        const r = resolveRelease(deps, String(input.release ?? ''));
        refuseClosed(r);
        const entries = Array.isArray(input.entries) && input.entries.length ? input.entries.map(String) : undefined;
        const done = await planAndApply(deps, r, ['create', 'place'], { ...(entries ? { entries } : {}), dryRun: input.dryRun === true });
        if (done.answer) { return done.answer; }
        const failed = (done.body!.failed as unknown[] | undefined)?.length ?? 0;
        return json({ ok: failed === 0, ...done.body, check: done.final?.check });
    } catch (e) {
        return thrownFailure(e);
    }
}

// ---------------------------------------------------------------------------
// tomAi_syncDependencies
// ---------------------------------------------------------------------------

export interface SyncDependenciesInput {
    release: string;
    dryRun?: boolean;
    /** Put each proposal to the user (asked and applied, or written as a question): services/dependencyProposals.ts. */
    askProposals?: boolean;
}

/** The counts of a rerun's answer, for the questions' outcome. */
function rerunSummary(text: string): { ok: boolean; findings?: number; proposals?: number; error?: string } {
    try {
        const a = JSON.parse(text) as { ok?: boolean; findings?: unknown[]; proposals?: unknown[]; error?: string };
        return { ok: a.ok === true, findings: a.findings?.length ?? 0, proposals: a.proposals?.length ?? 0, ...(a.error ? { error: a.error } : {}) };
    } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export async function syncDependenciesImpl(deps: DependencyToolDeps, input: SyncDependenciesInput): Promise<string> {
    try {
        const r = resolveRelease(deps, String(input.release ?? ''));
        refuseClosed(r);
        const done = await planAndApply(deps, r, ['create', 'place', 'update', 'messages'], { dryRun: input.dryRun === true });
        if (done.answer) { return done.answer; }
        const failed = (done.body!.failed as unknown[] | undefined)?.length ?? 0;
        const final = done.final!;
        const proposals = final.proposals ?? [];
        const answer: Record<string, unknown> = {
            ok: failed === 0,
            ...done.body,
            check: final.check,
            findings: final.check?.findings ?? [],
            proposals,
            derived: final.derived,
        };
        if (input.askProposals === true && input.dryRun !== true && proposals.length) {
            if (!deps.proposals) { return json({ ...answer, questionsError: 'the proposals cannot be put to the user here' }); }
            const known = proposals.map(parseProposal).filter((p): p is DependencyProposal => !!p);
            const release = `${r.product}@${r.version}`;
            const rerun = (): Promise<string> => syncDependenciesImpl(deps, { release });
            const resolved = await resolveProposals(release, known, deps.proposals(r, rerun));
            answer.questions = resolved.outcomes;
            if (resolved.rerun) { answer.rerun = resolved.rerun; }
        }
        return json(answer);
    } catch (e) {
        return thrownFailure(e);
    }
}

// ---------------------------------------------------------------------------
// tomAi_addDependencyChange
// ---------------------------------------------------------------------------

export interface AddDependencyChangeInput {
    release: string;
    /** The provider: its id (`PRV-PROV-<n>`) or its name in the `PRM`'s providers. */
    provider: string;
    form?: string;
    /** The document path of the interface in our specification. */
    interface: string;
    neededBy: { changeItems?: string[]; features?: string[]; stages?: string[]; deferred?: string[]; byContract?: string; byImplementation?: string; release?: string };
    /** The change items the entry serves (`CHI-ITEM-<n>`); in a release in work its marks are attributed to them. */
    changeItems?: string[] | string;
    todo: { title: string; description: string; priority?: string; due?: string };
    /**
     * Todos that already do the work (`<quest>/<id>`, often in the provider's quest, filed before the release model):
     * recorded for the entry instead of filing new ones.
     */
    existing?: string[];
    author?: string;
    expectedRevision?: string;
    dryRun?: boolean;
}

/** The entry as written: the todo fields beside `spec`, the specification-only fields under it. */
export function dependencyEntry(input: AddDependencyChangeInput, id: string, provider: string, form: string, qualifiedItems: string[]): Record<string, unknown> {
    const nb = input.neededBy ?? {};
    const neededBy: Record<string, unknown> = {
        ...(nb.changeItems?.length ? { changeItems: nb.changeItems } : {}),
        ...(nb.features?.length ? { features: nb.features } : {}),
        ...(nb.stages?.length ? { stages: nb.stages } : {}),
        ...(nb.deferred?.length ? { deferred: nb.deferred } : {}),
        ...(nb.byContract ? { byContract: nb.byContract } : {}),
        ...(nb.byImplementation ? { byImplementation: nb.byImplementation } : {}),
        ...(nb.release?.trim() ? { release: nb.release.trim() } : {}),
    };
    return {
        id,
        title: input.todo.title.trim(),
        description: input.todo.description.trim(),
        status: 'not-started',
        ...(input.todo.priority ? { priority: input.todo.priority } : {}),
        ...(input.todo.due ? { due: input.todo.due } : {}),
        item_types: ['dependency-change'],
        spec: {
            provider,
            form,
            interface: input.interface.trim(),
            neededBy,
            ...(qualifiedItems.length ? { changeItems: qualifiedItems } : {}),
        },
    };
}

/** Why the input cannot be written, before anything is read; undefined when it is complete. */
function addInputProblem(input: AddDependencyChangeInput): string | undefined {
    if (!input.provider?.trim()) { return '`provider` is required: its id (PRV-PROV-<n>) or its name in the PRM\'s providers.'; }
    if (!input.interface?.trim()) { return '`interface` is required: the document path of the interface in our specification (e.g. IIS/externalInterfaces/EIE-INTE-LST-4).'; }
    if (!input.todo?.title?.trim()) { return '`todo.title` is required.'; }
    // Why: the PRM's entry schema requires it; without it the write failed on a bare schema error.
    if (!input.todo.description?.trim()) { return '`todo.description` is required: every entry of the PRM\'s dependency changes has one (it becomes the filed todo\'s description).'; }
    if (input.form !== undefined && !(DEPENDENCY_FORMS as readonly string[]).includes(input.form)) { return `\`form\` is one of ${DEPENDENCY_FORMS.join(', ')}.`; }
    const nb = input.neededBy;
    if (!nb || typeof nb !== 'object') { return '`neededBy` is required: the change items, features, stages or deferred scope items that need it, and the phases by which.'; }
    if (input.todo.priority !== undefined && !['low', 'medium', 'high', 'critical'].includes(input.todo.priority)) { return '`todo.priority` is low, medium, high or critical.'; }
    if (input.todo.due !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(input.todo.due)) { return '`todo.due` is a date, YYYY-MM-DD.'; }
    for (const k of ['byContract', 'byImplementation'] as const) {
        if (nb[k] !== undefined && !PHASE.test(nb[k]!)) { return `\`neededBy.${k}\` is a phase of ours, phase1 … phase8.`; }
    }
    const bad = (values: string[] | undefined, pattern: RegExp): string[] => (values ?? []).filter((v) => !pattern.test(v));
    const badItems = bad(nb.changeItems, CHANGE_ITEM);
    if (badItems.length) { return `\`neededBy.changeItems\` are change items of this release, CHI-ITEM-<n>: ${badItems.join(', ')}.`; }
    const badFeatures = bad(nb.features, /^FPE-[A-Z0-9]+(-[A-Z0-9]+)*$/);
    if (badFeatures.length) { return `\`neededBy.features\` are the Blueprint's features, FPE-…: ${badFeatures.join(', ')}.`; }
    const badStages = bad(nb.stages, /^STAGE-[A-Z0-9]+(-[A-Z0-9]+)*$/);
    if (badStages.length) { return `\`neededBy.stages\` are the Blueprint's stages, STAGE-…: ${badStages.join(', ')}.`; }
    const badDeferred = bad(nb.deferred, /^DFSCP-[A-Z0-9]+(-[A-Z0-9]+)*$/);
    if (badDeferred.length) { return `\`neededBy.deferred\` are the Blueprint's deferred scope items, DFSCP-…: ${badDeferred.join(', ')}.`; }
    if (!nb.changeItems?.length && !nb.features?.length && !nb.stages?.length && !nb.deferred?.length && !nb.byContract && !nb.byImplementation) {
        return '`neededBy` names nothing: give the change items, features, stages or deferred scope items that need it, or the phase by which.';
    }
    return undefined;
}

/** `a` compared with `b`, both `<major>.<minor>.<patch>`: negative, zero or positive. */
function compareVersions(a: string, b: string): number {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) { if (pa[i] !== pb[i]) { return pa[i] - pb[i]; } }
    return 0;
}

/**
 * Why `neededBy.release` cannot be written into `<product>@<version>`'s PRM, or undefined: it names a later release of
 * the same product, `<version>` or `<product>@<version>` (tom_specs_release_cycles.md §RCY-TIM-NXT). Another product's
 * release is a finding the release checks report, so it is not written.
 */
export function neededByReleaseProblem(value: string | undefined, product: string, version: string): string | undefined {
    if (value === undefined) { return undefined; }
    const m = /^(?:([a-z][a-z0-9_]*)@)?(\d+\.\d+\.\d+)$/.exec(value.trim());
    if (!m) { return `\`neededBy.release\` is a later release of ${product}: <version> or ${product}@<version>, not "${value}".`; }
    if (m[1] && m[1] !== product) { return `\`neededBy.release\` names a release of ${m[1]}, not of ${product}: an entry is moved only to a later release of its own product.`; }
    if (compareVersions(m[2], version) <= 0) { return `\`neededBy.release\` is a release after ${version}, not ${m[2]}.`; }
    return undefined;
}

/** The provider named by id or name; a refusal naming the providers there are. */
function findProvider(release: SpecRelease, name: string): SpecRelease['providers'][number] {
    const wanted = name.trim();
    const found = release.providers.find((p) => p.id === wanted) ?? release.providers.find((p) => (p.name ?? '').toLowerCase() === wanted.toLowerCase());
    if (!found) {
        const there = release.providers.map((p) => `${p.id}${p.name ? ` (${p.name})` : ''}`);
        throw new ReleaseInputError('unknownProvider', `The PRM has no provider "${wanted}"${there.length ? `: ${there.join(', ')}` : ' (it lists none: add the provider first)'}.`, { providers: there });
    }
    return found;
}

/** One todo the entry records instead of filing: where it is, its status and the `source` it carries now. */
interface ExistingTodo { ref: string; quest: string; id: string; status?: string; source?: string }

/**
 * The todos `existing` names, read before anything is written. Refused: a malformed or repeated reference
 * (`usageError`), a todo that is not there, deleted or a pointer (`unknownTodo`), a todo that carries a `source` already
 * (`sourceTaken`: one todo, one entry — another entry's, or another origin's, would be overwritten).
 */
function existingTodos(deps: DependencyToolDeps, refs: unknown): ExistingTodo[] {
    if (refs === undefined) { return []; }
    if (!Array.isArray(refs) || !refs.length) { throw new ReleaseInputError('usageError', '`existing` is a non-empty list of todos, `<quest>/<id>`.'); }
    const resolver = deps.apply.todos.resolver();
    const seen = new Set<string>();
    return refs.map((raw) => {
        const ref = String(raw).trim();
        const m = /^([^/\s]+)\/([^/\s]+)$/.exec(ref);
        if (!m) { throw new ReleaseInputError('usageError', `\`existing\` names todos as \`<quest>/<id>\`, not "${ref}".`); }
        if (seen.has(ref)) { throw new ReleaseInputError('usageError', `\`existing\` names ${ref} twice.`); }
        seen.add(ref);
        const found = resolver.find(m[1], m[2]);
        // An archived todo counts (completed work is often archived); a deleted one does not, as for :spec-dep-update.
        if (!found || found.sibling === 'deleted' || typeof found.entry.ref === 'string') {
            throw new ReleaseInputError('unknownTodo', `Quest ${m[1]} has no todo "${m[2]}" (live or archived; a pointer names its record instead).`, { todo: ref });
        }
        const source = typeof found.entry.source === 'string' && found.entry.source.trim() ? found.entry.source.trim() : undefined;
        if (source) {
            throw new ReleaseInputError('sourceTaken', `${ref} carries the source ${source} already: a todo is recorded for one entry (its source names it back).`, { todo: ref, source });
        }
        return { ref, quest: m[1], id: m[2], ...(typeof found.entry.status === 'string' ? { status: found.entry.status } : {}) };
    });
}

/** The source a todo of entry `id` carries, as `:spec-dep-update` writes it: `tomspecs:<the PRM relative to --root>#<id>`. */
export function dependencySource(deps: SpecReleaseDeps, r: ResolvedRelease, id: string): string {
    const rel = path.relative(path.resolve(deps.release.root), path.resolve(r.prm)).split(path.sep).join('/');
    return `tomspecs:${rel}#${id}`;
}

/**
 * Record `todos` for the written entry `id`: each gets the entry's `source`, then `:spec-dep-update --applied` writes
 * them into its `generated` and back-syncs its state. A failed run puts the sources back.
 */
async function recordExisting(deps: DependencyToolDeps, r: ResolvedRelease, id: string, todos: ExistingTodo[]): Promise<Record<string, unknown>> {
    const source = dependencySource(deps, r, id);
    const set: ExistingTodo[] = [];
    try {
        for (const t of todos) { deps.apply.todos.update(t.quest, t.id, { source }); set.push(t); }
        const applied: DepApplyResult['applied'] = {
            format: 'dependency-update-applied', formatVersion: '1.0',
            created: todos.map((t, n) => ({ key: `${id}/existing-${n + 1}`, entry: id, todo: t.ref, ...(t.status ? { status: t.status } : {}) })),
        };
        const run = await runDepUpdate(deps, r, { applied });
        if (!run.plan) { throw Object.assign(new Error('the applied run answered no plan'), { failure: JSON.parse(runFailure(deps, run.run, {})) as unknown }); }
        return { ok: true, entry: id, source, todos: todos.map((t) => t.ref), prmWrites: run.plan.prmWrites, check: run.plan.check };
    } catch (e) {
        const putBack: string[] = [];
        for (const t of set) { try { deps.apply.todos.update(t.quest, t.id, { source: null }); putBack.push(t.ref); } catch { /* reported: it keeps the source */ } }
        const failure = (e as { failure?: unknown }).failure;
        return { ok: false, entry: id, error: (e as Error).message, ...(failure ? { appliedError: failure } : {}), sourcesPutBack: putBack };
    }
}

export async function addDependencyChangeImpl(deps: DependencyToolDeps, input: AddDependencyChangeInput): Promise<string> {
    try {
        const problem = addInputProblem(input ?? ({} as AddDependencyChangeInput));
        if (problem) { throw new ReleaseInputError('usageError', problem); }
        const r = resolveRelease(deps, String(input.release ?? ''));
        refuseClosed(r);
        const laterRelease = neededByReleaseProblem(input.neededBy.release, r.product, r.version);
        if (laterRelease) { throw new ReleaseInputError('usageError', laterRelease); }
        const loaded = loadDocument(deps, r.prm);
        if (loaded.readOnlyReason) { throw new ReleaseInputError('readOnly', loaded.readOnlyReason); }
        if (input.expectedRevision !== undefined && input.expectedRevision !== loaded.revision) {
            throw new ReleaseInputError('revisionConflict', `The PRM is at revision ${loaded.revision}, not the expected ${input.expectedRevision}. Read it again.`, { revision: loaded.revision });
        }
        const model = deps.service.model;
        const release = specReleaseOfPrm(model, loaded.document);
        if (!release) { throw new ReleaseInputError('prmInvalid', `${path.basename(r.prm)} holds no release.`); }
        if (release.dependencyChangesError) {
            throw new ReleaseInputError('embeddedParse', `The PRM's dependency changes (${release.dependencyChangesPath}) do not read (${release.dependencyChangesError}): fix the block first.`);
        }
        const provider = findProvider(release, input.provider);
        const existing = existingTodos(deps, input.existing);
        const form = input.form ?? FORM_OF_KIND[provider.kind ?? ''];
        if (!form) { throw new ReleaseInputError('usageError', `The provider ${provider.id} has no kind the form follows from (${provider.kind ?? 'none'}): give \`form\`.`); }
        // The change items: local ids for the marks, `<product>@<version>#CHI-ITEM-<n>` in the entry.
        const items = changeItemsFor(deps, input.changeItems).map((i) => i.replace(/^.*#/, ''));
        const badItems = items.filter((i) => !CHANGE_ITEM.test(i));
        if (badItems.length) { throw new ReleaseInputError('usageError', `\`changeItems\` are change items of this release, CHI-ITEM-<n>: ${badItems.join(', ')}.`); }
        const known = new Set(release.changeItems.map((c) => c.id));
        const unknownItems = [...items, ...(input.neededBy.changeItems ?? [])].filter((i) => !known.has(i));
        if (unknownItems.length) {
            throw new ReleaseInputError('unknownChangeItem', `The change set of ${r.product}@${r.version} has no ${[...new Set(unknownItems)].join(', ')}.`, { changeItems: [...known] });
        }
        const marked = specChangeMode(release) === SpecChangeMode.MARKED;
        if (marked && !items.length) {
            throw new ReleaseInputError('noActiveChangeItem', `${r.product}@${r.version} is in work: the entry is written as release change marks, which name the change items it serves. Give \`changeItems\` (e.g. ["CHI-ITEM-3"]), or set the run's chat variable \`active-change-items\`.`);
        }
        const next = 1 + release.dependencyChanges.reduce((max, d) => Math.max(max, Number(/^DEP-(\d+)$/.exec(d.id)?.[1] ?? 0)), 0);
        const id = `DEP-${next}`;
        const entry = dependencyEntry(input, id, provider.id, form, items.map((i) => `${r.product}@${r.version}#${i}`));
        const current = embedded(loaded.document, release.dependencyChangesPath);
        const list = [...(Array.isArray(current) ? current : []), entry];
        if (marked) {
            const context = new SpecChangeContext(items, { author: memberAuthorFor(deps, input.author) });
            new SpecChangeWriter(loaded.document, context, { model }).setEmbedded(release.dependencyChangesPath, list);
        } else {
            loaded.document.setEmbedded(release.dependencyChangesPath, list, { model });
        }
        const prmBefore = existing.length && input.dryRun !== true ? fs.readFileSync(r.prm, 'utf8') : undefined;
        const saved = await deps.store.save(loaded, { expectedRevision: input.expectedRevision, dryRun: input.dryRun === true });
        const base = {
            release: `${r.product}@${r.version}`, entry: id, provider: provider.id, form, written: saved.written, revision: saved.revision,
            prm: toWorkspacePath(deps, r.prm),
            ...(marked ? { changeMarks: { release: r.version, changeItems: items } } : {}),
        };
        if (input.dryRun === true || !saved.written) { return json({ ok: true, ...base, filed: null, ...(existing.length ? { recorded: null, existing: existing.map((t) => t.ref) } : {}) }); }
        if (existing.length) {
            // The work is there already: record it for the entry instead of filing new todos.
            const recorded = await recordExisting(deps, r, id, existing);
            if (recorded.ok !== true && prmBefore !== undefined) {
                // All or nothing: an entry left written but unrecorded would be filed again (new todos) by the next filing.
                fs.writeFileSync(r.prm, prmBefore, 'utf8');
                return json({ ok: false, ...base, written: false, entryRemoved: true, filed: null, recorded });
            }
            return json({ ok: recorded.ok === true, ...base, filed: null, recorded });
        }
        // Filed at once: the plan's create and place for this entry.
        const filed = JSON.parse(await fileDependencyChangesImpl(deps, { release: `${r.product}@${r.version}`, entries: [id] })) as Record<string, unknown>;
        return json({ ok: filed.ok === true, ...base, filed });
    } catch (e) {
        return thrownFailure(e);
    }
}

// ---------------------------------------------------------------------------
// The live ports
// ---------------------------------------------------------------------------

/** The live apply ports: the candidates write path, the partner placement, the release-todo writer, the user's ask. */
export function liveDependencyApplyPorts(): DependencyApplyPorts {
    const { liveCandidatePorts } = require('./releaseCandidatesLive') as typeof import('./releaseCandidatesLive');
    const { livePartnerMemberPorts } = require('./partner-member-tools') as typeof import('./partner-member-tools');
    const { liveReleaseTodoWriterPorts } = require('./release-todo-tools') as typeof import('./release-todo-tools');
    const writer = require('../services/releaseTodoWriter') as typeof import('../services/releaseTodoWriter');
    const { readQuestProducts } = require('../utils/questProducts') as typeof import('../utils/questProducts');
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    const ctx = liveReleaseDeps().release;
    return {
        todos: liveCandidatePorts(),
        partner: livePartnerMemberPorts(),
        joinReleaseTodo: async (release, group) => {
            const ports = liveReleaseTodoWriterPorts();
            const rel = writer.findReleaseTodo(ports.lookup, release);
            if (!rel) { return { ok: false, code: 'noReleaseTodo', error: `${release} has no release todo yet` }; }
            const phases = Array.isArray(rel.entry.phases) ? (rel.entry.phases as unknown[]).flatMap((p) => (Array.isArray(p) ? p.map(String) : [])) : [];
            const phaseTodo = phases[0] ?? (Array.isArray(rel.entry.comprised_of) ? String(rel.entry.comprised_of[0] ?? '') : '');
            if (!phaseTodo) { return { ok: false, code: 'noPhaseTodo', error: `the release todo ${rel.quest}/${rel.id} has no release phase todo yet` }; }
            let run: string | undefined;
            try { run = (require('../services/queueRoleContext') as typeof import('../services/queueRoleContext')).currentQueueRole()?.run; } catch { /* outside the queue */ }
            const r = await writer.updateReleaseTodo(ports, { release, changes: [{ op: 'addMember', phaseTodo, member: group }], reason: 'a dependency group filed by the dependency update' }, { quest: WsPaths.getWorkspaceQuestId() || 'default', ...(run ? { run } : {}) });
            return r.ok ? { ok: true, releaseTodo: `${rel.quest}/${rel.id}`, phaseTodo } : { ok: false, code: r.code, error: r.error };
        },
        confirmOptional: async (create) => {
            const { ASK_USER_PICKER_TOOL } = require('./user-interaction-tools') as typeof import('./user-interaction-tools');
            const text = await ASK_USER_PICKER_TOOL.execute({
                title: `Create the optional todo "${create.title}" (${create.entry}, ${create.role})?`,
                prompt: 'The dependency update proposes it; it is created only when you say so.',
                items: [{ label: 'Create it', value: 'yes' }, { label: 'Do not create it', value: 'no' }],
                canPickMany: false, matchOnDescription: false,
            });
            try { return (JSON.parse(String(text)) as { selected?: { value?: string } }).selected?.value === 'yes'; } catch { return false; }
        },
        providerProduct: (_provider, quest) => {
            const products = readQuestProducts(ctx.questsRoot, quest);
            return products.length === 1 ? products[0].id : undefined;
        },
    };
}

// ---------------------------------------------------------------------------
// The proposals put to the user (services/dependencyProposals.ts)
// ---------------------------------------------------------------------------

/** The keys of a document's JSON form that are keyed by path. */
const PATH_KEYED = ['content', 'forms', 'lists', 'headlines', 'codeSpecs', 'units', 'changes'] as const;

const under = (key: string, at: string): boolean => key === at || key.startsWith(`${at}/`);

/**
 * The JSON form of the provider's interface extract `theirs` (a fragment body), its section at `at` placed where
 * `reference` holds it: a body taken before extracts kept the items ahead of a kept one holds an item of a scalar
 * list at an earlier position, and read as it is it would write an empty value at `at` (tom_specs checksplit14).
 */
export function adoptedFragmentJson(model: SpecModel, tree: SomMetaTree, theirs: string, reference: SpecDocumentType, at: string): Record<string, unknown> {
    const fragment = yamlDecode(theirs, tree).document;
    alignExtract(model, fragment, reference, at);
    return fragment.toJson() as Record<string, unknown>;
}

/**
 * `view` (a document's JSON form) with the subtree at `at` taken from `fragment`: every value at or below `at` dropped,
 * then the fragment's values at or below it written. The list holding `at` keeps its items.
 */
export function replaceSubtreeJson(view: Record<string, unknown>, fragment: Record<string, unknown>, at: string): Record<string, unknown> {
    const out: Record<string, unknown> = { ...view };
    for (const k of PATH_KEYED) {
        const mine = { ...((view[k] as Record<string, unknown> | undefined) ?? {}) };
        for (const key of Object.keys(mine)) { if (under(key, at)) { delete mine[key]; } }
        for (const [key, value] of Object.entries((fragment[k] as Record<string, unknown> | undefined) ?? {})) {
            if (under(key, at)) { mine[key] = value; }
        }
        if (Object.keys(mine).length) { out[k] = mine; } else { delete out[k]; }
    }
    return out;
}

type EntryRecord = Record<string, unknown> & { id?: unknown; spec?: Record<string, unknown> };

/** An embedded value of the data model (maps as `Map`) as plain objects. */
function plainOf(value: unknown): unknown {
    if (Array.isArray(value)) { return value.map(plainOf); }
    if (value instanceof Map) { return Object.fromEntries([...value].map(([k, v]) => [String(k), plainOf(v)])); }
    return value;
}

/**
 * The dependency changes after `option` of a proposal on `entry` (memberAdded, todoDeleted); undefined for an option
 * that changes no entry. `todo` is the proposal's todo (`<quest>/<id>`), `title` the added todo's title.
 */
export function entriesAfter(list: readonly EntryRecord[], entry: string, option: string, todo: string | undefined, title?: string): EntryRecord[] | undefined {
    const at = list.findIndex((e) => e.id === entry);
    if (at < 0) { throw new Error(`the PRM has no dependency change ${entry}`); }
    const held = list[at];
    const spec = { ...(held.spec ?? {}) };
    const generated = Array.isArray(spec.generated) ? (spec.generated as Array<Record<string, unknown>>) : [];
    const withSpec = (next: Record<string, unknown>): EntryRecord[] => list.map((e, i) => (i === at ? { ...held, spec: next } : e));
    switch (option) {
        case 'addToEntry':
            if (!todo) { throw new Error('the proposal names no todo'); }
            return withSpec({ ...spec, generated: [...generated.filter((g) => g.todo !== todo), { todo }] });
        case 'refile':
            return withSpec({ ...spec, generated: generated.filter((g) => g.todo !== todo) });
        case 'markRefused':
            return withSpec({ ...spec, state: 'refused' });
        case 'newEntry': {
            if (!todo) { throw new Error('the proposal names no todo'); }
            const next = 1 + list.reduce((max, e) => Math.max(max, Number(/^DEP-(\d+)$/.exec(String(e.id))?.[1] ?? 0)), 0);
            const copied: Record<string, unknown> = {};
            for (const k of ['provider', 'form', 'interface', 'neededBy', 'changeItems']) { if (spec[k] !== undefined) { copied[k] = spec[k]; } }
            return [...list, { id: `DEP-${next}`, title: title?.trim() || `${String(held.title ?? entry)} (added by the provider)`, status: 'not-started', item_types: ['dependency-change'], spec: { ...copied, generated: [{ todo }] } }];
        }
        default:
            return undefined;
    }
}

/**
 * The proposals answered in this window (their `proposalKey` → the option, or `written`): a proposal the next update
 * brings again is not asked again (services/dependencyProposals.ts, *Asked once*).
 */
const ANSWERED_PROPOSALS = new Map<string, string>();

/** The live proposal ports of release `r` (the asks, the writes into the PRM, the integration specification and the todos). */
export function liveDependencyProposalPorts(deps: DependencyToolDeps, r: ResolvedRelease, rerun: () => Promise<string>): ProposalPorts {
    const release = `${r.product}@${r.version}`;
    const model = deps.service.model;
    const readPrm = () => {
        const loaded = loadDocument(deps, r.prm);
        const rel = specReleaseOfPrm(model, loaded.document);
        if (!rel) { throw new Error(`${path.basename(r.prm)} holds no release`); }
        return { loaded, rel };
    };
    const entryOf = (id: string) => readPrm().rel.dependencyChanges.find((d) => d.id === id);
    const localItems = (items: readonly string[]): string[] => items.map((i) => i.replace(/^.*#/, ''));
    const todoRefParts = (ref: string | null | undefined): [string, string] | undefined => {
        const m = /^([^/]+)\/(.+)$/.exec(ref ?? '');
        return m ? [m[1], m[2]] : undefined;
    };
    const questTodo = (): typeof import('../managers/questTodoManager') => require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
    /** Write the PRM's dependency changes: release change marks for the entry's change items while the release is in work. */
    const writeEntries = async (entry: string, next: EntryRecord[]): Promise<void> => {
        const { loaded, rel } = readPrm();
        if (specChangeMode(rel) === SpecChangeMode.MARKED) {
            const items = localItems(rel.dependencyChanges.find((d) => d.id === entry)?.neededByChangeItems ?? []);
            const context = new SpecChangeContext(items.length ? items : changeItemsFor(deps, undefined).map((i) => i.replace(/^.*#/, '')), { author: memberAuthorFor(deps, undefined) });
            new SpecChangeWriter(loaded.document, context, { model }).setEmbedded(rel.dependencyChangesPath, next);
        } else {
            loaded.document.setEmbedded(rel.dependencyChangesPath, next, { model });
        }
        await deps.store.save(loaded, {});
    };
    const scratch = (): string => {
        const now = new Date();
        const yymmdd = `${String(now.getFullYear()).slice(2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
        const dir = path.join(deps.wsRoot, 'ztmp', `${r.quest}_${yymmdd}_${r.product}-${r.version}_dependency-questions`);
        fs.mkdirSync(dir, { recursive: true });
        return dir;
    };
    /** The live sources of a question's context (services/dependencyProposalContext.ts): the IIS now, its git history, the todos. */
    const contextSources = (): import('../services/dependencyProposalContext').ProposalContextSources => {
        const iisFile = releaseDocument(r, 'iis');
        const iis = iisFile ? loadDocument(deps, iisFile) : undefined;
        const { SomSpecInspector } = require('../services/som-spec-inspector') as typeof import('../services/som-spec-inspector');
        const inspector = iis ? new SomSpecInspector(deps.service, iis.document) : undefined;
        const git = (args: string[]): string => execFileSync('git', args, { cwd: path.dirname(iisFile as string), encoding: 'utf8', maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
        const rel = (): string => path.relative(git(['rev-parse', '--show-toplevel']).trim(), fs.realpathSync(iisFile as string)).split(path.sep).join('/');
        return {
            model,
            metaTree: (rootType) => deps.service.metaTree(rootType),
            iis: iis ? { document: iis.document, rootType: iis.root.type } : null,
            ...(inspector ? { summary: (at: string) => { try { return inspector.summary(at); } catch { return {}; } } } : {}),
            ...(iisFile ? {
                history: {
                    commitsSince: (since: string, max: number) => git(['log', `-n${max}`, '--format=%h%x09%s', `${since}..HEAD`, '--', rel()])
                        .split('\n').filter((l) => l.includes('\t')).map((l) => ({ sha: l.slice(0, l.indexOf('\t')), subject: l.slice(l.indexOf('\t') + 1) })),
                    textAt: (sha: string) => { try { return git(['show', `${sha}:${rel()}`]); } catch { return null; } },
                },
            } : {}),
            todo: (ref) => {
                const parts = todoRefParts(ref);
                const t = parts ? questTodo().findTodoById(parts[0], parts[1]) : undefined;
                return t ? {
                    ...(t.title ? { title: t.title } : {}), status: t.status,
                    ...(typeof (t as { release?: unknown }).release === 'string' ? { release: (t as { release: string }).release } : {}),
                    processes: ((t as { processes?: Array<{ process?: string; status?: string | null }> }).processes ?? []),
                } : undefined;
            },
        };
    };
    return {
        context: (p, facts) => {
            const { buildProposalContext } = require('../services/dependencyProposalContext') as typeof import('../services/dependencyProposalContext');
            return buildProposalContext(contextSources(), p, facts);
        },
        facts: (entry) => {
            const d = entryOf(entry);
            return {
                ...(d?.title ? { title: d.title } : {}), ...(d?.provider ? { provider: d.provider } : {}), ...(d?.interface ? { interface: d.interface } : {}),
                features: [...(d?.neededByFeatures ?? [])], changeItems: [...(d?.neededByChangeItems ?? [])],
            };
        },
        processRuns: () => {
            const { liveTodoResolver } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
            const { laneOpen } = require('../utils/releaseEventRouting') as typeof import('../utils/releaseEventRouting');
            const { releaseRunName } = require('../utils/processRuns') as typeof import('../utils/processRuns');
            const records = liveTodoResolver().liveEntries(r.quest).filter((t) => typeof t.entry.ref !== 'string')
                .map((t) => ({ quest: t.quest, id: String(t.entry.id), entry: t.entry }));
            return laneOpen(records, releaseRunName(r.product, r.version));
        },
        nightMode: () => {
            try { return (require('../services/nightMode') as typeof import('../services/nightMode')).isNightMode(); } catch { return false; }
        },
        nightAskMinutes: () => {
            const { nightAskMinutesOf } = require('../services/dependencyProposals') as typeof import('../services/dependencyProposals');
            let configured: unknown;
            try { configured = (require('../utils/sendToChatConfig') as typeof import('../utils/sendToChatConfig')).loadSendToChatConfig()?.releaseMaster?.dependencyAskNightMinutes; } catch { configured = undefined; }
            return nightAskMinutesOf(configured);
        },
        ask: async (p, q, timeoutMinutes) => {
            const timeout = timeoutMinutes !== undefined ? { timeoutMinutes } : {};
            if (q.document) {
                const { ASK_IN_MD_BROWSER_TOOL } = require('./ask-in-md-browser-tool') as typeof import('./ask-in-md-browser-tool');
                const file = path.join(scratch(), `${q.id}.md`);
                fs.writeFileSync(file, q.document);
                const answer = JSON.parse(String(await ASK_IN_MD_BROWSER_TOOL.execute({
                    filePath: file, title: q.title, keepFile: false,
                    buttons: q.options.map((o) => ({ id: `dep-${o.id}`, label: o.label })), ...timeout,
                }))) as { button?: string | null; timedOut?: boolean; closed?: boolean; cancelled?: boolean; error?: string };
                if (answer.error) { throw new Error(answer.error); }
                if (answer.timedOut) { return { timedOut: true }; }
                const option = typeof answer.button === 'string' ? answer.button.replace(/^dep-/, '') : undefined;
                return option ? { option } : { closed: true };
            }
            const { ASK_USER_LIVE_TOOL } = require('./ask-user-tool') as typeof import('./ask-user-tool');
            const { optionOfAskReply } = require('../services/dependencyProposals') as typeof import('../services/dependencyProposals');
            const reply = String(await ASK_USER_LIVE_TOOL.execute({
                title: q.title, questions: [q.text],
                choices: q.options.map((o) => ({ id: `dep-${o.id}`, label: o.label, kind: 'answer' as const })), ...timeout,
            }));
            if (reply.startsWith('askUser error')) { throw new Error(reply); }
            const option = optionOfAskReply(reply, q.options.map((o) => o.id));
            if (option) { return { option }; }
            // No option in the reply: the ceiling's fallback answer when it waited out, else words without a choice.
            return timeoutMinutes !== undefined && !/^The (answers|user clicked)/.test(reply) ? { timedOut: true } : { closed: true };
        },
        askMembers: async (_ps, q, timeoutMinutes) => {
            const { ASK_USER_LIVE_TOOL } = require('./ask-user-tool') as typeof import('./ask-user-tool');
            const { memberOptionsOfAskReply } = require('../services/dependencyProposals') as typeof import('../services/dependencyProposals');
            const choices = [
                ...q.options.map((o) => ({ id: `dep-all-${o.id}`, label: `All: ${o.label}`, kind: 'answer' as const, question: 1 })),
                ...q.members.flatMap((_m, i) => q.options.map((o) => ({ id: `dep-m${i + 1}-${o.id}`, label: o.label, kind: 'answer' as const, question: i + 2 }))),
            ];
            const reply = String(await ASK_USER_LIVE_TOOL.execute({
                title: q.title,
                questions: [`${q.text}\n\n**For all of them:**`, ...q.members.map((m, i) => `${i + 1}. \`${m.todo}\`${m.title ? ` — ${m.title}` : ''}`)],
                choices, ...(timeoutMinutes !== undefined ? { timeoutMinutes } : {}),
            }));
            if (reply.startsWith('askUser error')) { throw new Error(reply); }
            const options = memberOptionsOfAskReply(reply, q.members.map((m) => m.todo), q.options.map((o) => o.id));
            if (Object.keys(options).length) { return { options }; }
            return timeoutMinutes !== undefined && !/^The (answers|user clicked)/.test(reply) ? { timedOut: true } : { closed: true };
        },
        titles: (todos) => {
            const out: Record<string, string> = {};
            for (const ref of todos) {
                const parts = todoRefParts(ref);
                const title = parts ? questTodo().findTodoById(parts[0], parts[1])?.title : undefined;
                if (title) { out[ref] = title; }
            }
            return out;
        },
        answered: (key) => ANSWERED_PROPOSALS.get(key),
        remember: (key, answer) => { ANSWERED_PROPOSALS.set(key, answer); },
        apply: async (p, option) => {
            const d = entryOf(p.entry);
            if (!d) { return { ok: false, error: `the PRM has no dependency change ${p.entry}` }; }
            if (option === 'adopt') {
                const iis = releaseDocument(r, 'iis');
                if (!iis) { return { ok: false, error: `${release} has no integration specification` }; }
                if (!d.interface) { return { ok: false, error: `${p.entry} names no interface section` }; }
                if (!p.theirs?.trim()) { return { ok: false, error: 'the proposal carries no interface of the provider' }; }
                const { SpecDocument } = require('tom_som_typescript_runtime') as typeof import('tom_som_typescript_runtime');
                const loaded = loadDocument(deps, iis);
                if (loaded.readOnlyReason) { return { ok: false, error: loaded.readOnlyReason }; }
                const view = SpecChangeWriter.releaseView(loaded.document, { model });
                const fragment = adoptedFragmentJson(model, deps.service.metaTree(loaded.root.type), p.theirs, view, d.interface);
                const after = new SpecDocument();
                after.loadJson(replaceSubtreeJson(view.toJson() as Record<string, unknown>, fragment, d.interface));
                const items = localItems(d.neededByChangeItems);
                const { rel } = readPrm();
                if (specChangeMode(rel) === SpecChangeMode.MARKED) {
                    const context = new SpecChangeContext(items.length ? items : changeItemsFor(deps, undefined).map((i) => i.replace(/^.*#/, '')), { author: memberAuthorFor(deps, undefined) });
                    new SpecChangeWriter(loaded.document, context, { model }).adopt(after, { view });
                } else {
                    loaded.document.loadJson(after.toJson());
                }
                await deps.store.save(loaded, {});
                return { ok: true, detail: `their interface written into ${toWorkspacePath(deps, iis)} at ${d.interface}` };
            }
            if (option === 'send') {
                const ref = todoRefParts(p.todo);
                if (!ref) { return { ok: false, error: 'the proposal names no filed todo' }; }
                if (!p.ours?.trim()) { return { ok: false, error: 'the proposal carries no interface of ours' }; }
                const updated = questTodo().updateTodo(ref[0], ref[1], { body: p.ours, body_type: 'application/vnd.tom.tomspecs.fragment+yaml' });
                return updated ? { ok: true, detail: `${p.todo}'s body replaced with our interface section` } : { ok: false, error: `${p.todo} was not found` };
            }
            const held = readPrm();
            const current = plainOf(embedded(held.loaded.document, held.rel.dependencyChangesPath));
            const ref = p.kind === 'memberAdded' ? (p.theirs ?? p.todo ?? undefined) : (p.ours ?? p.todo ?? undefined);
            const parts = todoRefParts(ref);
            const title = parts ? questTodo().findTodoById(parts[0], parts[1])?.title : undefined;
            const next = entriesAfter(Array.isArray(current) ? current as EntryRecord[] : [], p.entry, option, ref ?? undefined, title);
            if (!next) { return { ok: false, error: `the option ${option} changes nothing that can be written` }; }
            await writeEntries(p.entry, next);
            return { ok: true, detail: `${p.entry} ${option === 'newEntry' ? 'gave a new dependency change' : option === 'markRefused' ? 'marked refused' : option === 'refile' ? 'is filed again by the next update' : 'records the added todo'}` };
        },
        writeQuestion: async (p, q, why) => {
            if (p.concerns === 'text') {
                const iis = releaseDocument(r, 'iis');
                const at = entryOf(p.entry)?.interface;
                if (!iis || !at) { return { ok: false, error: !iis ? `${release} has no integration specification` : `${p.entry} names no interface section` }; }
                const { specInsertQuestionImpl } = require('./spec-annotation-tools') as typeof import('./spec-annotation-tools');
                const question = {
                    id: q.id, topic: `${p.entry} ${p.kind}`, text: `${q.text}\n\nWritten as a question because ${why}.`,
                    options: q.options.map((o) => `${o.label}: ${o.effect}`),
                    ...(q.recommended ? { recommended: String.fromCharCode(97 + q.options.findIndex((o) => o.id === q.recommended)) } : {}),
                };
                const answer = JSON.parse(await specInsertQuestionImpl(deps, { file: iis, path: at, question })) as { ok?: boolean; error?: string };
                return answer.ok ? { ok: true, where: `${toWorkspacePath(deps, iis)} at ${at}, question ${q.id}` } : { ok: false, error: answer.error ?? 'refused' };
            }
            // A question on a todo: into that todo's decisions; a deleted todo's goes to the release todo.
            const live = (ref: string | null | undefined) => {
                const parts = todoRefParts(ref);
                const t = parts ? questTodo().findTodoById(parts[0], parts[1]) : undefined;
                return parts && t && !['completed', 'cancelled'].includes(t.status) ? { quest: parts[0], todo: t } : undefined;
            };
            let target = p.kind === 'todoDeleted' ? undefined : live(p.theirs ?? p.todo);
            if (!target) {
                const { liveTodoResolver } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
                const rel = liveTodoResolver().liveEntries(r.quest).find((x) => x.entry.group_kind === 'release' && x.entry.release === release);
                target = rel ? live(`${r.quest}/${String(rel.entry.id)}`) : undefined;
            }
            if (!target) { return { ok: false, error: 'no live todo to hold the question (the proposal\'s todo is gone and the release has no release todo)' }; }
            const decision = {
                summary: `${release} ${p.entry}: ${p.kind} — ${q.options.map((o) => o.label).join(' / ')}`,
                decision_needed: `${q.text}\n\nWritten as a question because ${why}.`,
            };
            questTodo().updateTodo(target.quest, target.todo.id, { decisions: [...(target.todo.decisions ?? []), decision], status: 'decision-needed' });
            return { ok: true, where: `${target.quest}/${target.todo.id} (decisions)` };
        },
        rerun: async () => rerunSummary(await rerun()),
        log: (line) => { try { (require('../utils/queueLogger') as typeof import('../utils/queueLogger')).logQueue(line); } catch { /* no log */ } },
    };
}

function liveDeps(): DependencyToolDeps {
    return { ...liveReleaseDeps(), apply: liveDependencyApplyPorts(), proposals: (r, rerun) => liveDependencyProposalPorts(liveDeps(), r, rerun) };
}

/** The update of `release` as the extension runs it by itself (relevt3, services/dependencyAutoSync.ts): no proposals asked. */
export async function liveSyncDependencies(release: string): Promise<Record<string, unknown>> {
    return JSON.parse(await syncDependenciesImpl(liveDeps(), { release })) as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// The tool definitions
// ---------------------------------------------------------------------------

const RELEASE_PARAM = { type: 'string', description: 'The release, `<product>@<version>` (a version alone: the quest\'s only product).' };

export const ADD_DEPENDENCY_CHANGE_TOOL: SharedToolDefinition<AddDependencyChangeInput> = {
    name: 'tomAi_addDependencyChange',
    displayName: 'Add Dependency Change',
    description:
        'Write one dependency change into a release\'s `PRM` (`DEPCH`) with the next `DEP-<n>`, then file it at once (tomAi_fileDependencyChanges). '
        + '`provider` a provider of the `PRM` (`PRV-PROV-<n>` or its name); `form` (change, candidate, negotiation, fork, product) defaults from its kind; '
        + '`interface` the document path in our specification; `neededBy` {changeItems, features, stages, deferred (`DFSCP-…`), byContract, byImplementation} (phases phase1…8), `release` (a later release of the same product that needs the entry: the dependency check leaves it out of this release\'s gate); '
        + '`todo` {title, description, priority, due}. In a release in work the write is release change marks attributed to `changeItems` '
        + '(default: chat variable `active-change-items`; none: `noActiveChangeItem`). '
        + '`existing` [`<quest>/<id>`]: todos that already do the work (e.g. completed in the provider\'s quest) are recorded for the entry instead of filed: each gets the entry\'s `source`, then `--applied` (`unknownTodo`, `sourceTaken`: one todo, one entry). '
        + 'Refused: `unknownProvider`, `unknownChangeItem`, `releaseClosed`, `revisionConflict`, `embeddedParse`. Answers '
        + '`{ok, entry, form, written, revision, changeMarks?, filed, recorded?}`.',
    tags: ['release', 'tomspecs', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['release', 'provider', 'interface', 'neededBy', 'todo'],
        properties: {
            release: RELEASE_PARAM,
            provider: { type: 'string', description: 'The provider: `PRV-PROV-<n>` or its name in the PRM\'s providers.' },
            form: { type: 'string', enum: [...DEPENDENCY_FORMS], description: 'Default: from the provider\'s kind.' },
            interface: { type: 'string', description: 'The document path of the interface in our specification, e.g. `IIS/externalInterfaces/EIE-INTE-LST-4`.' },
            neededBy: {
                type: 'object',
                properties: {
                    changeItems: { type: 'array', items: { type: 'string' }, description: 'Change items of this release, `CHI-ITEM-<n>`.' },
                    features: { type: 'array', items: { type: 'string' }, description: 'The Blueprint\'s features, `FPE-…`.' },
                    stages: { type: 'array', items: { type: 'string' }, description: 'The Blueprint\'s stages, `STAGE-…`.' },
                    deferred: { type: 'array', items: { type: 'string' }, description: 'The Blueprint\'s deferred scope items that wait for the change, `DFSCP-…`.' },
                    byContract: { type: 'string', description: 'The phase of ours before which the interface is agreed, phase1…8.' },
                    byImplementation: { type: 'string', description: 'The phase of ours before which it is in production at the provider, phase1…8.' },
                    release: { type: 'string', description: 'A later release of the same product that needs it, `<version>` or `<product>@<version>`: the dependency check leaves the entry out of this release\'s gate, and the next release\'s folder makes it its own.' },
                },
            },
            changeItems: CHANGE_ITEMS_PARAM,
            todo: {
                type: 'object',
                required: ['title', 'description'],
                properties: {
                    title: { type: 'string' },
                    description: { type: 'string', description: 'What the provider does and why; every PRM entry has one.' },
                    priority: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
                    due: { type: 'string', description: 'YYYY-MM-DD.' },
                },
            },
            existing: { type: 'array', items: { type: 'string' }, description: 'Todos that already do the work, `<quest>/<id>` (live or archived): recorded for the entry (source set, `--applied`), nothing filed.' },
            author: { type: 'string', description: 'In a release in work: the review member the marks are attributed to.' },
            expectedRevision: { type: 'string', description: 'The PRM\'s revision when read; refused when it moved since.' },
            dryRun: { type: 'boolean', description: 'Answer what would be written; nothing written or filed.' },
        },
    },
    execute: async (input) => addDependencyChangeImpl(liveDeps(), input ?? ({} as AddDependencyChangeInput)),
};

export const FILE_DEPENDENCY_CHANGES_TOOL: SharedToolDefinition<FileDependencyChangesInput> = {
    name: 'tomAi_fileDependencyChanges',
    displayName: 'File Dependency Changes',
    description:
        'File a release\'s dependency changes: `tomspecs :spec-dep-update` plans, and only its `create` and `place` are applied for `entries` (default '
        + 'every unfiled entry), then the created todos go back with `--applied` (the PRM\'s `generated` lists). Todos are created in the owning product\'s '
        + 'quest (ids `<stem>_<n>_<date code>-…`), a candidate placed in the provider product\'s candidates group, a change group in the partner\'s quest '
        + 'through its quest master; a new group joins the release todo once there is one. Each entry all or nothing (a failed one rolled back, `failed`). '
        + 'Answers `{ok, release, entries, created, notes, failed?, prmWrites, check}`; `dryRun` answers the plan.',
    tags: ['release', 'tomspecs', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['release'],
        properties: {
            release: RELEASE_PARAM,
            entries: { type: 'array', items: { type: 'string' }, description: 'Only these entries, `DEP-<n>`. Default: every entry not filed yet.' },
            dryRun: { type: 'boolean', description: 'Answer the plan; nothing written or filed.' },
        },
    },
    execute: async (input) => fileDependencyChangesImpl(liveDeps(), input ?? ({} as FileDependencyChangesInput)),
};

export const SYNC_DEPENDENCIES_TOOL: SharedToolDefinition<SyncDependenciesInput> = {
    name: 'tomAi_syncDependencies',
    displayName: 'Sync Dependencies',
    description:
        'The whole dependency update of a release (`tomspecs :spec-dep-update`): files what is unfiled, back-syncs the filed todos into the PRM, checks, '
        + 'writes the planning state, and applies its plan — `create`, `place`, `update` (the owner\'s tracking flow, a moved or placed todo\'s `source`) and '
        + '`messages` (a withdrawn entry to the provider\'s quest master). Answers `{ok, release, entries, created, failed?, prmWrites, check, findings, '
        + 'proposals, derived}`: `proposals` (interfaceChanged, negotiationOutcome, bodyRefresh, memberAdded, todoDeleted) are for a person and never '
        + 'applied by the update. `askProposals: true` puts each to the user once, one question each (todos: one per kind and entry) (while the release\'s process runs: attended it waits '
        + 'for the answer, in night mode `releaseMaster.dependencyAskNightMinutes`), applies the answer and runs the update again; one nobody answers '
        + 'is written as a question (text: at the interface section of the integration specification; a todo: into its `decisions`), answered in '
        + '`questions` with where. `dryRun` answers the plan.',
    tags: ['release', 'tomspecs', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['release'],
        properties: {
            release: RELEASE_PARAM,
            dryRun: { type: 'boolean', description: 'Answer the plan; nothing written or filed.' },
            askProposals: { type: 'boolean', description: 'Put each proposal to the user and apply the answer, or write it as a question. Default false.' },
        },
    },
    execute: async (input) => syncDependenciesImpl(liveDeps(), input ?? ({} as SyncDependenciesInput)),
};

export const RELEASE_DEPENDENCY_TOOLS = [ADD_DEPENDENCY_CHANGE_TOOL, FILE_DEPENDENCY_CHANGES_TOOL, SYNC_DEPENDENCIES_TOOL];
