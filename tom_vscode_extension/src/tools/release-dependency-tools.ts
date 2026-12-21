/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention -- the live ports load on use; the todo schema's YAML keys (snake_case) */
/**
 * The dependency tools of a release (release_cycles 09a_rcy1), on the bundled `tomspecs :spec-dep-update` and
 * services/dependencyPlanApply.ts:
 *
 *   - tomAi_addDependencyChange   — one entry written into the `PRM`'s dependency changes (`DEPCH`) with the next
 *                                   `DEP-<n>`, then filed at once
 *   - tomAi_fileDependencyChanges — the plan's `create` and `place` applied for the named (or every unfiled) entries,
 *                                   then `--applied`
 *   - tomAi_syncDependencies      — the whole update (file, back-sync, check, writes) and its plan applied; the
 *                                   findings and the proposals answered
 *
 * Each takes a release `<product>@<version>` (spec-release-tools.ts resolveRelease: the `PRM` in
 * `<spec-root>/releases/<version>/`, its Blueprint `documents/*.sbp.tomspecs.yaml` and integration specification
 * `documents/*.iis.tomspecs.yaml` when there) and passes `--quests-root` (the workspace's `_ai/quests`) and the
 * product's quest as `--owner-quest`. The plan and the applied record are scratch files beside the `PRM`, removed
 * after the run.
 */

import * as fs from 'fs';
import * as path from 'path';
import { SpecChangeContext, SpecChangeMode, SpecChangeWriter, embedded, specChangeMode, specReleaseOfPrm, type SpecRelease } from 'tom_som_typescript_runtime';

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

// ---------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------

export interface DependencyToolDeps extends SpecReleaseDeps {
    /** How a plan is applied on the todo side; the live one writes through the todo writers. */
    apply: DependencyApplyPorts;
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
}

export async function syncDependenciesImpl(deps: DependencyToolDeps, input: SyncDependenciesInput): Promise<string> {
    try {
        const r = resolveRelease(deps, String(input.release ?? ''));
        refuseClosed(r);
        const done = await planAndApply(deps, r, ['create', 'place', 'update', 'messages'], { dryRun: input.dryRun === true });
        if (done.answer) { return done.answer; }
        const failed = (done.body!.failed as unknown[] | undefined)?.length ?? 0;
        const final = done.final!;
        return json({
            ok: failed === 0,
            ...done.body,
            check: final.check,
            findings: final.check?.findings ?? [],
            proposals: final.proposals ?? [],
            derived: final.derived,
        });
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
    neededBy: { changeItems?: string[]; features?: string[]; stages?: string[]; byContract?: string; byImplementation?: string; release?: string };
    /** The change items the entry serves (`CHI-ITEM-<n>`); in a release in work its marks are attributed to them. */
    changeItems?: string[] | string;
    todo: { title: string; description?: string; priority?: string; due?: string };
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
        ...(nb.byContract ? { byContract: nb.byContract } : {}),
        ...(nb.byImplementation ? { byImplementation: nb.byImplementation } : {}),
        ...(nb.release?.trim() ? { release: nb.release.trim() } : {}),
    };
    return {
        id,
        title: input.todo.title.trim(),
        ...(input.todo.description?.trim() ? { description: input.todo.description.trim() } : {}),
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
    if (input.form !== undefined && !(DEPENDENCY_FORMS as readonly string[]).includes(input.form)) { return `\`form\` is one of ${DEPENDENCY_FORMS.join(', ')}.`; }
    const nb = input.neededBy;
    if (!nb || typeof nb !== 'object') { return '`neededBy` is required: the change items, features or stages that need it, and the phases by which.'; }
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
    if (!nb.changeItems?.length && !nb.features?.length && !nb.stages?.length && !nb.byContract && !nb.byImplementation) {
        return '`neededBy` names nothing: give the change items, features or stages that need it, or the phase by which.';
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
        const saved = await deps.store.save(loaded, { expectedRevision: input.expectedRevision, dryRun: input.dryRun === true });
        const base = {
            release: `${r.product}@${r.version}`, entry: id, provider: provider.id, form, written: saved.written, revision: saved.revision,
            prm: toWorkspacePath(deps, r.prm),
            ...(marked ? { changeMarks: { release: r.version, changeItems: items } } : {}),
        };
        if (input.dryRun === true || !saved.written) { return json({ ok: true, ...base, filed: null }); }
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

function liveDeps(): DependencyToolDeps {
    return { ...liveReleaseDeps(), apply: liveDependencyApplyPorts() };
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
        + '`interface` the document path in our specification; `neededBy` {changeItems, features, stages, byContract, byImplementation} (phases phase1…8), `release` (a later release of the product that needs the entry: the dependency check leaves it out of this release\'s gate); '
        + '`todo` {title, description, priority, due}. In a release in work the write is release change marks attributed to `changeItems` '
        + '(default: chat variable `active-change-items`; none: `noActiveChangeItem`). `neededBy.release` must be a later release of the same product. Refused: `unknownProvider`, `unknownChangeItem`, `releaseClosed`, `revisionConflict`, `embeddedParse`. Answers '
        + '`{ok, entry, form, written, revision, changeMarks?, filed}`.',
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
                    byContract: { type: 'string', description: 'The phase of ours before which the interface is agreed, phase1…8.' },
                    byImplementation: { type: 'string', description: 'The phase of ours before which it is in production at the provider, phase1…8.' },
                    release: { type: 'string', description: 'A later release of the same product that needs it, `<version>` or `<product>@<version>`: the dependency check leaves the entry out of this release\'s gate, and the next release\'s folder makes it its own.' },
                },
            },
            changeItems: CHANGE_ITEMS_PARAM,
            todo: {
                type: 'object',
                required: ['title'],
                properties: {
                    title: { type: 'string' },
                    description: { type: 'string' },
                    priority: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
                    due: { type: 'string', description: 'YYYY-MM-DD.' },
                },
            },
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
        + 'writes the planning state, and applies its plan — `create`, `place`, `update` (the owner\'s tracking flow, a moved entry\'s `source`) and '
        + '`messages` (a withdrawn entry to the provider\'s quest master). Answers `{ok, release, entries, created, failed?, prmWrites, check, findings, '
        + 'proposals, derived}`: `proposals` (interfaceChanged, negotiationOutcome, bodyRefresh, memberAdded, todoDeleted) are for a person and never '
        + 'applied. `dryRun` answers the plan.',
    tags: ['release', 'tomspecs', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['release'],
        properties: {
            release: RELEASE_PARAM,
            dryRun: { type: 'boolean', description: 'Answer the plan; nothing written or filed.' },
        },
    },
    execute: async (input) => syncDependenciesImpl(liveDeps(), input ?? ({} as SyncDependenciesInput)),
};

export const RELEASE_DEPENDENCY_TOOLS = [ADD_DEPENDENCY_CHANGE_TOOL, FILE_DEPENDENCY_CHANGES_TOOL, SYNC_DEPENDENCIES_TOOL];
