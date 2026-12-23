/* eslint-disable @typescript-eslint/no-require-imports -- the live ports load the window's modules on use */
/**
 * The release tools no earlier todo built (release_cycles 10_rcy12), each taking a release as `<product>@<version>`
 * and a product by its id (or `<product>@<quest>`), resolving folders by the convention `<product folder>/releases/<version>/`:
 *
 *   - tomAi_listReleases          — the rows of RELEASES with their lights (`buildReleaseView`)
 *   - tomAi_startRelease          — the release start (services/releaseStart.ts): folder, release todo, lane, process,
 *                                   lease, change set, selection — all or nothing
 *   - tomAi_listIncomingRequests  — INCOMING REQUESTS and its Sent tab (services/incomingRequests.ts)
 *   - tomAi_checkDependencies     — `tomspecs :spec-dep-check --json`, read-only; its last result kept in
 *                                   `results/dep-check.json` (the DEPENDENCIES view and the explorer read it)
 *
 * tomAi_getReleaseState (tools/release-todo-tools.ts) answers the release todo's part and the release view's.
 */

import * as fs from 'fs';
import * as path from 'path';

import type { SharedToolDefinition } from './shared-tool-registry';
import { startRelease, type ReleaseStartPorts, type StartCaller, type StartRelease, type StartReleaseInput } from '../services/releaseStart';
import type { ProductView, ReleaseModel, ReleaseViewAnswer } from '../utils/releaseView';
import { RELEASE_LIGHT_ICON } from '../utils/releasesTreeModel';
import type { PlanningPorts } from '../services/releasePlanning';
import type { BinaryRun } from '../services/dartBinariesStatus';

const json = (x: unknown): string => JSON.stringify(x);
const RELEASE_ARG = { type: 'string', description: 'The release, `<product>@<version>` (a version alone: the quest\'s only product).' };
const PRODUCT_ARG = { type: 'string', description: 'The product: its id (in the window\'s quest), or `<product>@<quest>`.' };

// ---------------------------------------------------------------------------
// tomAi_listReleases
// ---------------------------------------------------------------------------

export type ReleaseState = 'inWork' | 'planned' | 'released' | 'all';
export interface ListReleasesInput { quest?: string; product?: string; state?: ReleaseState }

/** One row of RELEASES as data. */
export interface ReleaseRow {
    release: string;
    quest: string;
    product: string;
    version: string;
    status: ReleaseModel['status'];
    light: string;
    lightLabel: string;
    kind?: string;
    line?: string;
    position?: string;
    reasons: string[];
    atRisk: boolean;
    atRiskReasons: string[];
    marks: string[];
    releaseTodo?: string;
    owedReplays: number;
}

function rowOf(r: ReleaseModel): ReleaseRow {
    const rel = r.prm?.release ?? {};
    const p = r.releaseTodo?.process;
    const s = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
    return {
        release: r.ref, quest: r.quest, product: r.product, version: r.version, status: r.status, light: r.light, lightLabel: RELEASE_LIGHT_ICON[r.light].label,
        ...(s(rel.kind) ? { kind: s(rel.kind) } : {}), ...(s(rel.line) ? { line: s(rel.line) } : {}),
        ...(p ? { position: p.completed ? 'completed' : `${p.phase} › ${p.step}` } : {}),
        reasons: r.reasons, atRisk: r.atRisk, atRiskReasons: r.atRiskReasons, marks: r.marks,
        ...(r.releaseTodo ? { releaseTodo: `${r.quest}/${r.releaseTodo.id}` } : {}),
        owedReplays: r.prm?.owedReplays.length ?? 0,
    };
}

/** The rows of `view` the filters keep. */
export function listReleases(view: ReleaseViewAnswer, input: ListReleasesInput): { ok: true; releases: ReleaseRow[]; products: string[] } {
    const state = input.state ?? 'all';
    const product = input.product?.trim();
    const products = view.products.filter((p: ProductView) => (!input.quest || p.quest === input.quest)
        && (!product || p.product === product || p.ref === product));
    const releases = products.flatMap((p) => [...p.inWork, ...p.planned, ...p.released]).filter((r) => state === 'all' || r.status === state).map(rowOf);
    return { ok: true, releases, products: products.map((p) => p.ref) };
}

export function listReleasesImpl(view: () => ReleaseViewAnswer | undefined, input: ListReleasesInput): string {
    const v = view();
    if (!v) { return json({ ok: false, code: 'noReleaseView', error: 'This window has no Tom root or no _ai: there are no releases.' }); }
    if (input.state && !['inWork', 'planned', 'released', 'all'].includes(input.state)) {
        return json({ ok: false, code: 'usageError', error: `Unknown state "${input.state}": inWork, planned, released, all.` });
    }
    return json(listReleases(v, input));
}

function liveView(): ReleaseViewAnswer | undefined {
    const { liveReleaseViewSources } = require('./releaseViewLive') as typeof import('./releaseViewLive');
    const { buildReleaseView } = require('../utils/releaseView') as typeof import('../utils/releaseView');
    const sources = liveReleaseViewSources();
    return sources ? buildReleaseView(sources, { releasedLimit: 'all' }) : undefined;
}

export const LIST_RELEASES_TOOL: SharedToolDefinition<ListReleasesInput> = {
    name: 'tomAi_listReleases',
    displayName: 'List Releases',
    description:
        'The rows of RELEASES as data (`buildReleaseView` over the workspace\'s quests): per release `{release, quest, product, version, status, light, lightLabel, kind, line, position, reasons, atRisk, atRiskReasons, marks, releaseTodo, owedReplays}`. '
        + 'Filters: `quest`, `product` (an id or `<product>@<quest>`), `state` (inWork, planned, released, all — the default). Read-only.',
    tags: ['release', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            quest: { type: 'string' },
            product: PRODUCT_ARG,
            state: { type: 'string', enum: ['inWork', 'planned', 'released', 'all'], description: 'Default all.' },
        },
    },
    execute: async (input) => listReleasesImpl(liveView, input ?? {}),
};

// ---------------------------------------------------------------------------
// tomAi_listIncomingRequests
// ---------------------------------------------------------------------------

export interface ListIncomingRequestsInput { quest?: string; product?: string; direction?: 'incoming' | 'sent'; status?: string }

export interface IncomingRequestsDeps {
    ports: PlanningPorts;
    windowQuest(): string;
    /** The product ids of `quest`. */
    products(quest: string): string[];
    /** The INCOMING REQUESTS reading (services/incomingRequests.ts); replaceable in a test. */
    requests?: Pick<typeof import('../services/incomingRequests'), 'incomingRequests' | 'sentRequests'>;
}

export function listIncomingRequestsImpl(deps: IncomingRequestsDeps, input: ListIncomingRequestsInput): string {
    const { incomingRequests, sentRequests } = deps.requests ?? (require('../services/incomingRequests') as typeof import('../services/incomingRequests'));
    const direction = input.direction ?? 'incoming';
    if (direction !== 'incoming' && direction !== 'sent') { return json({ ok: false, code: 'usageError', error: `Unknown direction "${direction}": incoming, sent.` }); }
    const quest = input.quest?.trim() || deps.windowQuest();
    const product = input.product?.trim();
    const productId = product?.split('@')[0];
    if (direction === 'sent') {
        const sent = sentRequests(deps.ports, quest, productId, !productId).filter((r) => !input.status || r.status === input.status);
        return json({ ok: true, direction, quest, ...(productId ? { product: productId } : {}), requests: sent });
    }
    const refs = product ? [product.includes('@') ? product : `${product}@${quest}`] : deps.products(quest).map((p) => `${p}@${quest}`);
    const out: Array<Record<string, unknown>> = [];
    for (const ref of refs) {
        const r = incomingRequests(deps.ports, ref);
        if (!r.ok) { if (product) { return json(r); } continue; }
        // Every incoming request is proposed (a decided one leaves the list).
        if (input.status && input.status !== 'proposed') { continue; }
        out.push(...r.requests.map((q) => ({ product: `${r.product}@${r.quest}`, status: 'proposed', ...q })));
    }
    return json({ ok: true, direction, quest, ...(productId ? { product: productId } : {}), requests: out });
}

function liveIncomingDeps(): IncomingRequestsDeps {
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    const { readQuestProducts } = require('../utils/questProducts') as typeof import('../utils/questProducts');
    return {
        ports: (require('./release-planning-tools') as typeof import('./release-planning-tools')).livePlanningPorts(),
        windowQuest: () => WsPaths.getWorkspaceQuestId() || 'default',
        products: (quest) => readQuestProducts(WsPaths.ai('quests') ?? '', quest).map((p) => p.id),
    };
}

export const LIST_INCOMING_REQUESTS_TOOL: SharedToolDefinition<ListIncomingRequestsInput> = {
    name: 'tomAi_listIncomingRequests',
    displayName: 'List Incoming Requests',
    description:
        'INCOMING REQUESTS and its Sent tab as data. `direction: incoming` (default): the proposed candidates of the quest\'s products (`product` narrows it) — `{product, member, record, title, status, requesterQuest, requesterRelease, neededBy, category, reason, recommendation, since, body}`; '
        + '`sent`: the requests this quest made elsewhere — `{todo, record, title, provider, status, changeItem, withdraw}`, of `product` or every one. `quest` default the window\'s; `status` keeps one candidate status. Read-only.',
    tags: ['release', 'candidates', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            quest: { type: 'string' },
            product: PRODUCT_ARG,
            direction: { type: 'string', enum: ['incoming', 'sent'], description: 'Default incoming.' },
            status: { type: 'string', description: 'Only this candidate status (proposed, accepted, refused, withdrawn, taken, ...).' },
        },
    },
    execute: async (input) => listIncomingRequestsImpl(liveIncomingDeps(), input ?? {}),
};

// ---------------------------------------------------------------------------
// tomAi_checkDependencies
// ---------------------------------------------------------------------------

export interface CheckDependenciesDeps {
    release: import('./spec-release-tools').SpecReleaseDeps;
    /** How `tomspecs :spec-dep-check <args>` runs; replaceable in a test. */
    run?: (args: string[], cwd: string) => Promise<BinaryRun>;
}

export const DEP_CHECK_RESULT = 'dep-check';

export async function checkDependenciesImpl(deps: CheckDependenciesDeps, input: { release?: string }): Promise<string> {
    const { resolveRelease, ReleaseInputError } = require('./spec-release-tools') as typeof import('./spec-release-tools');
    const { releaseDocument, openPrmSet } = require('./release-dependency-tools') as typeof import('./release-dependency-tools');
    const { readSpecJsonRun, runSpecRelease } = require('../services/spec-checks') as typeof import('../services/spec-checks');
    const { DartBinaryMissing, BinaryRunTimedOut, dartBinariesHelp } = require('../services/dartBinariesStatus') as typeof import('../services/dartBinariesStatus');
    const { toWorkspacePath } = require('./spec-tool-common') as typeof import('./spec-tool-common');
    try {
        const r = resolveRelease(deps.release, String(input.release ?? '').trim());
        const blueprint = releaseDocument(r, 'sbp');
        const integration = releaseDocument(r, 'iis');
        const args = ['--prm', r.prm, '--quests-root', deps.release.release.questsRoot,
            ...(blueprint ? ['--blueprint', blueprint] : []), ...(integration ? ['--integration', integration] : []),
            ...openPrmSet(deps.release, r).flatMap((p) => ['--prm-set', p]), '--json'];
        const run = readSpecJsonRun('dep-check', await (deps.run ?? ((a, cwd) => runSpecRelease('dep-check', a, { cwd })))(args, r.specRoot));
        if (run.outcome === 'binaryOutdated') { return json({ ok: false, code: 'binaryOutdated', error: 'The bundled tomspecs does not know :spec-dep-check: rebuild the extension\'s binaries and reload the window.', ...dartBinariesHelp() }); }
        if (run.outcome !== 'clean' && run.outcome !== 'findings') {
            return json({ ok: false, code: run.outcome === 'refused' ? String(run.refused?.code ?? 'refused') : run.outcome, error: run.stderr.join('\n') || `tomspecs :spec-dep-check exited ${run.exitCode}` });
        }
        const result = run.json ?? {};
        // Its last result, as every check of a release keeps it (results/<check>.json).
        const file = path.join(r.folder, 'results', `${DEP_CHECK_RESULT}.json`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...result }, null, 2)}\n`);
        const findings = Array.isArray(result.findings) ? result.findings : [];
        return json({ ok: true, release: `${r.product}@${r.version}`, clean: run.outcome === 'clean', findingCount: findings.length, findings, ...(result.outcome !== undefined ? { outcome: result.outcome } : {}), result: toWorkspacePath(deps.release, file) });
    } catch (e) {
        if (e instanceof ReleaseInputError) { return json({ ok: false, code: e.code, error: e.message, ...e.extra }); }
        if (e instanceof DartBinaryMissing) { return json({ ok: false, code: 'binaryMissing', error: e.message, expected: e.expected, ...dartBinariesHelp() }); }
        if (e instanceof BinaryRunTimedOut) { return json({ ok: false, code: 'timedOut', error: e.message, timeoutMs: e.timeoutMs }); }
        return json({ ok: false, code: 'failed', error: (e as Error).message });
    }
}

export const CHECK_DEPENDENCIES_TOOL: SharedToolDefinition<{ release?: string }> = {
    name: 'tomAi_checkDependencies',
    displayName: 'Check Dependencies',
    description:
        'The dependency double check of a release (tomspecs :spec-dep-check, read-only): its `PRM`\'s dependency changes and change items against the todo files — unfiled entries, todos gone or moved, an interface body drifted, a provider missing. '
        + 'The release\'s Blueprint and integration specification and the product\'s other open `PRM`s are passed when they exist. Answers `{ok, release, clean, findingCount, findings, result}`; the last result is kept in `results/dep-check.json` (the DEPENDENCIES view and the RELEASE EXPLORER show it). '
        + 'Refused: the release refusals, `binaryMissing`, `binaryOutdated`.',
    tags: ['release', 'dependencies', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: { type: 'object', required: ['release'], properties: { release: RELEASE_ARG } },
    execute: async (input) => checkDependenciesImpl({ release: (require('./spec-release-tools') as typeof import('./spec-release-tools')).liveReleaseDeps() }, input ?? {}),
};

// ---------------------------------------------------------------------------
// tomAi_startRelease
// ---------------------------------------------------------------------------

/** The caller of the release start: you (a view, the command, your own action), else the agent in its lane. */
export function liveStartCaller(fromView = false): StartCaller {
    const { isUserAction } = require('../services/tool-execution-context') as typeof import('../services/tool-execution-context');
    if (fromView || isUserAction()) { return { actor: 'user' }; }
    let run: string | undefined;
    try { run = (require('../services/queueRoleContext') as typeof import('../services/queueRoleContext')).currentQueueRole()?.run; } catch { /* outside the queue */ }
    return { actor: 'agent', ...(run ? { run } : {}) };
}

/** A release folder's `PRM` read: its release part. */
function readReleasePart(prmFile: string): { status?: string; kind?: string; line?: string; base?: string; path?: string } | undefined {
    try {
        const { SpecDocument, specReleaseOfPrm } = require('tom_som_typescript_runtime') as typeof import('tom_som_typescript_runtime');
        const { SomModelService } = require('../services/som-model-service') as typeof import('../services/som-model-service');
        const svc = SomModelService.instance;
        const rel = specReleaseOfPrm(svc.model, SpecDocument.fromYaml(fs.readFileSync(prmFile, 'utf8'), svc.metaTree('PRM')))?.release;
        if (!rel) { return undefined; }
        const s = (v: string | null): string | undefined => v ?? undefined;
        return { status: s(rel.status), kind: s(rel.kind), line: s(rel.line), base: s(rel.base), path: rel.path };
    } catch { return undefined; }
}

/** The product's releases from its release folders. */
export function releasesOfFolder(releasesDir: string, product: string): StartRelease[] {
    let names: string[] = [];
    try { names = fs.readdirSync(releasesDir).filter((n) => /^\d+\.\d+\.\d+$/.test(n)); } catch { return []; }
    return names.flatMap((version) => {
        const folder = path.join(releasesDir, version);
        const prm = path.join(folder, `${product}.prm.tomspecs.yaml`);
        if (!fs.existsSync(prm)) { return []; }
        const part = readReleasePart(prm) ?? {};
        const entries = fs.readdirSync(folder).filter((n) => !n.startsWith('.'));
        return [{ version, status: part.status ?? 'planned', ...(part.kind ? { kind: part.kind } : {}), ...(part.line ? { line: part.line } : {}), ...(part.base ? { base: part.base } : {}), onlyPrm: entries.length === 1 }];
    });
}

/** The live ports of the release start. */
export function liveReleaseStartPorts(ask?: (question: string) => Promise<boolean>): ReleaseStartPorts {
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    const { resolveProductRef } = require('../utils/questProducts') as typeof import('../utils/questProducts');
    const todos = () => require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
    const resolver = () => (require('../services/todoResolverLive') as typeof import('../services/todoResolverLive')).liveTodoResolver();
    const store = () => (require('../managers/processStateStore') as typeof import('../managers/processStateStore')).ProcessStateStore.instance;
    const leasePorts = () => (require('./leasesLive') as typeof import('./leasesLive')).liveReleaseLeasePorts();
    const lease = () => require('../services/releaseLease') as typeof import('../services/releaseLease');
    const questsRoot = WsPaths.ai('quests') ?? '';
    const root = WsPaths.tomRoot ?? '';
    const releasesDir = (p: { folder?: string }): string => path.join(p.folder ?? '', 'releases');
    const prmOf = (p: { product: string; folder?: string }, version: string): string => path.join(releasesDir(p), version, `${p.product}.prm.tomspecs.yaml`);
    const windowQuest = (): string => WsPaths.getWorkspaceQuestId() || 'default';
    return {
        product: (ref) => {
            const r = resolveProductRef(ref, { questsRoot, windowQuest: windowQuest(), root });
            if (!r.ok) { return { ok: false, code: r.code, error: r.error }; }
            if (r.quest !== windowQuest()) {
                return { ok: false, code: 'notOwner', error: `The product ${r.product} is quest ${r.quest}'s: its release is started in that quest's window, not from quest ${windowQuest()}.` };
            }
            return { ok: true, product: { quest: r.quest, product: r.product, name: r.name ?? r.product, ...(r.absoluteFolder ? { folder: r.absoluteFolder } : {}) } };
        },
        exists: (abs) => fs.existsSync(abs),
        releases: (p) => releasesOfFolder(releasesDir(p), p.product),
        releaseTodoOf: (quest, release) => {
            const t = resolver().liveEntries(quest).find((e) => e.entry.group_kind === 'release' && e.entry.release === release && typeof e.entry.ref !== 'string');
            return t ? String(t.entry.id) : undefined;
        },
        laneExists: (_quest, run) => (store()?.runs() ?? []).some((r) => r.run === run),
        leaseHolder: async (product, line) => {
            const p = leasePorts();
            if (!p) { return undefined; }
            const held = await lease().releaseLeaseOf(p, product, line);
            return held ? { quest: held.holder.quest, lane: held.holder.lane } : undefined;
        },
        changeSet: (quest, release, id) => {
            const r = resolver();
            const group = id
                ? r.liveEntries(quest).find((t) => String(t.entry.id) === id && t.entry.group_kind === 'change_set')
                : (require('../services/releaseCandidates') as typeof import('../services/releaseCandidates')).findChangeSetGroup(r, quest, release);
            if (!group) { return undefined; }
            const of = String(group.entry.release ?? release);
            const m = /^([a-z][a-z0-9_]*)@(\d+\.\d+\.\d+)$/.exec(of);
            const part = m && WsPaths.tomRoot ? readReleasePart(path.join(root, (require('../utils/questProducts') as typeof import('../utils/questProducts')).readQuestProducts(questsRoot, quest).find((x) => x.id === m[1])?.folder ?? '', 'releases', m[2], `${m[1]}.prm.tomspecs.yaml`)) : undefined;
            const started = of !== release && (!!part && part.status !== 'planned');
            return { id: String(group.entry.id), release: of, started: started || (of !== release && !!r.liveEntries(quest).find((t) => t.entry.group_kind === 'release' && t.entry.release === of)) };
        },
        ask: ask ?? (async (question) => {
            const { livePick } = require('./release-planning-tools') as typeof import('./release-planning-tools');
            return (await livePick(question, [{ id: 'yes', label: 'Start it' }, { id: 'no', label: 'Do not start' }], false))[0] === 'yes';
        }),
        createFolder: async (p, input) => {
            const { createReleaseFolderImpl, liveReleaseDeps } = require('./spec-release-tools') as typeof import('./spec-release-tools');
            const answer = JSON.parse(await createReleaseFolderImpl(liveReleaseDeps(), { product: p.product, version: input.version, kind: input.kind, line: input.line, ...(input.base ? { base: input.base } : {}) })) as { ok?: boolean; code?: string; error?: string };
            return answer.ok ? { ok: true } : { ok: false, code: answer.code ?? 'failed', error: answer.error ?? 'the release folder was not created' };
        },
        holdPlannedPrm: (p, version) => {
            const prm = prmOf(p, version);
            const text = fs.readFileSync(prm, 'utf8');
            fs.rmSync(path.dirname(prm), { recursive: true, force: true });
            return {
                restore: () => { fs.writeFileSync(prm, text); },
                abandon: () => { fs.mkdirSync(path.dirname(prm), { recursive: true }); fs.writeFileSync(prm, text); },
            };
        },
        removeFolder: (p, version) => { fs.rmSync(path.join(releasesDir(p), version), { recursive: true, force: true }); },
        createReleaseTodo: (release, title) => {
            const { createReleaseTodo } = require('../services/releaseTodoWriter') as typeof import('../services/releaseTodoWriter');
            const { liveReleaseTodoWriterPorts } = require('./release-todo-tools') as typeof import('./release-todo-tools');
            const r = createReleaseTodo(liveReleaseTodoWriterPorts(), { release, title }, { quest: windowQuest(), byUser: true });
            return r.ok ? { ok: true, id: r.id } : { ok: false, code: r.code, error: r.error };
        },
        deleteReleaseTodo: (quest, id) => { todos().deleteTodo(quest, id); },
        createLane: async (_quest, run) => {
            const { createReleaseLane } = require('./laneCreationLive') as typeof import('./laneCreationLive');
            const r = await createReleaseLane({ run, select: false });
            return r.ok ? { ok: true } : { ok: false, code: String(r.code ?? 'laneRefused'), error: String(r.error ?? `the lane ${run} was not created`) };
        },
        deleteLane: (_quest, run) => { store()?.deleteRuns([run]); },
        setUpAgentGroup: (release, quest, lane) => { (require('./agentCollabLive') as typeof import('./agentCollabLive')).setUpReleaseGroupHere(release, quest, lane); },
        takeDownAgentGroups: (release) => {
            const live = require('./agentCollabLive') as typeof import('./agentCollabLive');
            live.takeDownReleaseGroupsHere(release, 'the release start was undone');
        },
        startProcess: (quest, todoId, run, variables) => {
            const { startProcess } = require('../services/processStartService') as typeof import('../services/processStartService');
            const { liveProcessStartPorts } = require('./process-start-tools') as typeof import('./process-start-tools');
            const r = startProcess(liveProcessStartPorts(), { questId: quest, todoId, process: 'tom_specs', run, variables }, 'tool', { releaseStart: true });
            return r.ok ? { ok: true } : { ok: false, code: r.code, error: r.error };
        },
        markInWork: async (p, version) => {
            try {
                const { liveDeps } = require('./spec-tool-common') as typeof import('./spec-tool-common');
                const deps = liveDeps();
                const loaded = deps.store.load(prmOf(p, version));
                const part = readReleasePart(prmOf(p, version));
                if (!part?.path) { return { ok: false, code: 'prmInvalid', error: `${p.product}@${version}'s PRM holds no release part.` }; }
                loaded.document.setFormField(part.path, 'status', 'inWork');
                loaded.document.setFormField(part.path, 'actualStart', new Date().toISOString().slice(0, 10));
                await deps.store.save(loaded);
                return { ok: true };
            } catch (e) { return { ok: false, code: 'prmWrite', error: `The PRM of ${p.product}@${version} was not set in work: ${(e as Error).message}` }; }
        },
        claimLease: async (product, version, kind, owner) => {
            const p = leasePorts();
            // Without a coordination store (no named repository) the lease is not kept: nothing to claim.
            if (!p) { return { ok: true }; }
            const r = await lease().claimAtReleaseStart(p, { product, version, kind, owner, undo: async () => undefined });
            return r.ok ? { ok: true, ...(r.resource ? { resource: r.resource } : {}) } : { ok: false, code: r.code, error: r.error, ...('holder' in r ? { holder: r.holder } : {}) };
        },
        releaseLease: async (product, line, owner) => {
            const p = leasePorts();
            if (p) { await lease().releaseReleaseLease(p, product, line, owner, 'the release start was undone'); }
        },
        retargetChangeSet: (quest, groupId, release) => { todos().updateTodo(quest, groupId, { release } as never); },
        materialise: async (release) => {
            const { materialiseChangeSet } = require('../services/releasePlanning') as typeof import('../services/releasePlanning');
            const { livePlanningPorts } = require('./release-planning-tools') as typeof import('./release-planning-tools');
            const r = await materialiseChangeSet(livePlanningPorts(), release);
            return r.ok ? { ok: true, items: r.items.length } : { ok: false, code: r.code, error: r.error };
        },
        select: async (productRef, release) => {
            const { windowSelection } = require('../services/windowSelection') as typeof import('../services/windowSelection');
            const sel = windowSelection();
            if (!sel) { return; }
            await sel.selectProduct(productRef);
            await sel.selectRelease(release, productRef.split('@')[1]);
        },
    };
}

export async function startReleaseImpl(ports: ReleaseStartPorts, input: Partial<StartReleaseInput>, caller: StartCaller): Promise<string> {
    try {
        return json(await startRelease(ports, { ...input, product: input.product ?? '' }, caller));
    } catch (e) {
        return json({ ok: false, code: 'failed', error: (e as Error).message });
    }
}

export const START_RELEASE_TOOL: SharedToolDefinition<Partial<StartReleaseInput>> = {
    name: 'tomAi_startRelease',
    displayName: 'Start Release',
    description:
        'Start a release of `product` (an id, or `<product>@<quest>`; the quest\'s window): `kind` (initial, emergency, patch, minor, major), `version` (default the next for the kind from the last released one; initial 1.0.0), `line` (default `<major>.x`; an emergency the production line), `base` (default the newest released release of the line), `changeSet` (the planned change-set group; default the one planned for that version). '
        + 'All or nothing, in order: the release folder (:spec-release-create; a planned folder holding only its PRM completed), the release todo, the lane `rel-<product>-<x>_<y>_<z>`, tom_specs started on the release todo in it (variables release-version, release-folder, release-kind, release-line, process-subject; the PRM in work), the release lease (none for an emergency), the change set handed over. A failing step undoes the ones before it. '
        + 'An agent\'s call outside the planning lane, and an agent\'s emergency or major, asks you first. Refused: an unknown product, `notOwner`, `releaseTodoExists`, `releaseExists`, `laneExists`, `baseNotReleased`, `repositoryNotCloned`, `held`, `changeSetStarted`, `declined`. '
        + 'Answers `{ok, release, quest, folder, releaseTodo, lane, line, kind, base, lease, changeSet, selected}`.',
    tags: ['release', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['product', 'kind'],
        properties: {
            product: PRODUCT_ARG,
            kind: { type: 'string', enum: ['initial', 'emergency', 'patch', 'minor', 'major'] },
            version: { type: 'string', description: 'x.y.z; default proposed from the last released one.' },
            line: { type: 'string', description: 'Default `<major>.x`.' },
            base: { type: 'string', description: 'A released version; default the newest released one of the line.' },
            changeSet: { type: 'string', description: 'The planned change-set group (its todo id); default the one planned for the version.' },
        },
    },
    execute: async (input) => startReleaseImpl(liveReleaseStartPorts(), input ?? {}, liveStartCaller()),
};

export const RELEASE_TOOLS = [LIST_RELEASES_TOOL, START_RELEASE_TOOL, LIST_INCOMING_REQUESTS_TOOL, CHECK_DEPENDENCIES_TOOL];
