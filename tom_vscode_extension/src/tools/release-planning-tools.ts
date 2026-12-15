/* eslint-disable @typescript-eslint/no-require-imports -- the live ports load the window's modules on use */
/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys and the required modules' exported names */
/**
 * The release planning tools (release_cycles 08a_rcy2; the service: services/releasePlanning.ts; the todo side:
 * services/releaseCandidates.ts): `tomAi_proposeChangeItem`, `tomAi_decideCandidate`, `tomAi_planReleaseCandidates`
 * and `tomAi_planChangeSet`, with their live ports. (`planning-tools.ts` is plan mode, unrelated.)
 *
 * A tool call is an agent's (actor `agent`). The writing tools are an ask you confirm, except in the `planning` run
 * and in a release run's planning step (the tom_specs step `planning` of a `rel-…` lane). A release is
 * `<product>@<version>`, a product its id or `<product>@<quest>`; folders and files are found by the convention
 * `<product folder>/releases/<version>/<product>.prm.tomspecs.yaml`.
 */

import * as fs from 'fs';
import * as path from 'path';

import type { SharedToolDefinition } from './shared-tool-registry';
import { resolveCandidateProduct } from '../services/releaseCandidates';
import {
    decideCandidate, planChangeSet, planningRelease, planReleaseCandidates, proposeChangeItem, type ChangeSetOp, type ChangeSetRun, type DecideInput, type PlanChangeSetInput,
    type PlanningCaller, type PlanningPorts, type PrmState, type ProposeInput,
} from '../services/releasePlanning';

/** What the tools need beside the planning ports: who calls, and the ask outside the planning steps. */
export interface PlanningToolDeps {
    ports: PlanningPorts;
    caller(): PlanningCaller;
    /** Ask you to let a writing tool write (outside the planning run and a release run's planning step). */
    confirmWrite(summary: string): Promise<boolean>;
}

const json = (x: unknown): string => JSON.stringify(x);

/** A refusal the call meets before it could write: asked about, it would be refused anyway. */
function earlyRefusal(x: unknown): string | undefined {
    return x && typeof x === 'object' && (x as { ok?: unknown }).ok === false ? json(x) : undefined;
}

/** The ask before a writing tool writes, outside the planning steps; undefined when it may write. */
async function writeRefusal(deps: PlanningToolDeps, caller: PlanningCaller, summary: string): Promise<string | undefined> {
    if (caller.actor === 'user' || caller.planningStep) { return undefined; }
    const yes = await deps.confirmWrite(summary);
    return yes ? undefined : json({ ok: false, code: 'declined', error: `Not written: you declined (${summary}).` });
}

export async function proposeChangeItemImpl(deps: PlanningToolDeps, input: Partial<ProposeInput>): Promise<string> {
    const caller = deps.caller();
    const early = earlyRefusal(resolveCandidateProduct(deps.ports.candidates, input.product ?? ''));
    if (early) { return early; }
    const what = input.todo ? `propose ${input.todo} to ${input.product}` : `propose "${input.title ?? ''}" to ${input.product}`;
    const no = await writeRefusal(deps, caller, what);
    if (no) { return no; }
    return json(proposeChangeItem(deps.ports, { ...input, product: input.product ?? '' } as ProposeInput, caller));
}

export async function decideCandidateImpl(deps: PlanningToolDeps, input: Partial<DecideInput>): Promise<string> {
    const caller = deps.caller();
    // A refusal by an agent is refused before any ask: it is always the user's.
    if (input.decision === 'refuse' && caller.actor !== 'user') {
        return json(decideCandidate(deps.ports, { ...input, product: input.product ?? '', candidate: input.candidate ?? '' } as DecideInput, caller));
    }
    const early = earlyRefusal(resolveCandidateProduct(deps.ports.candidates, input.product ?? ''));
    if (early) { return early; }
    const no = await writeRefusal(deps, caller, `${input.decision ?? '?'} the candidate ${input.candidate ?? '?'} of ${input.product ?? '?'}`);
    if (no) { return no; }
    return json(decideCandidate(deps.ports, { ...input, product: input.product ?? '', candidate: input.candidate ?? '' } as DecideInput, caller));
}

export async function planReleaseCandidatesImpl(deps: PlanningToolDeps, input: { product?: string; release?: string }): Promise<string> {
    return json(planReleaseCandidates(deps.ports, { product: input.product ?? '', ...(input.release ? { release: input.release } : {}) }));
}

export async function planChangeSetImpl(deps: PlanningToolDeps, input: Partial<PlanChangeSetInput>): Promise<string> {
    const caller = deps.caller();
    const counts = [['add', input.add], ['remove', input.remove], ['move', input.move], ['confirm', input.confirm]]
        .filter(([, v]) => Array.isArray(v) && v.length).map(([k, v]) => `${k} ${(v as unknown[]).length}`).join(', ');
    const early = earlyRefusal(planningRelease(deps.ports, input.release ?? ''));
    if (early) { return early; }
    if (!counts) { return json({ ok: false, code: 'noChanges', error: 'Give at least one of add, remove, move, confirm.' }); }
    const no = await writeRefusal(deps, caller, `plan the change set of ${input.release ?? '?'}: ${counts || 'nothing'}`);
    if (no) { return no; }
    return json(await planChangeSet(deps.ports, { ...input, release: input.release ?? '' }, caller));
}

// ---------------------------------------------------------------------------
// Live ports
// ---------------------------------------------------------------------------

/** The release's PRM as the TypeScript runtime reads it. */
function livePrm(quest: string, product: string, version: string): PrmState | undefined {
    const { productFolders } = require('./releaseCandidatesLive') as typeof import('./releaseCandidatesLive');
    const f = productFolders(quest, product);
    if (!f) { return undefined; }
    const spec = require('./spec-release-tools') as typeof import('./spec-release-tools');
    const prm = spec.releasePrmOf(path.join(f.releasesDir, version), product);
    if (!prm) { return undefined; }
    const deps = spec.liveReleaseDeps();
    const { SpecDocument, specReleaseOfPrm } = require('tom_som_typescript_runtime') as typeof import('tom_som_typescript_runtime');
    const { text } = deps.store.readText(prm);
    const release = specReleaseOfPrm(deps.service.model, SpecDocument.fromYaml(text, deps.service.metaTree('PRM')));
    if (!release) { return undefined; }
    const r = release.release;
    return {
        kind: r.kind ?? '', status: r.status ?? 'planned', ...(r.line ? { line: r.line } : {}),
        items: release.changeItems.map((i) => ({ id: i.id, ...(i.todo ? { todo: i.todo } : {}), ...(i.status ? { status: i.status } : {}), ...(i.category ? { category: i.category } : {}) })),
    };
}

/** `:spec-change-set` on the release's PRM: the operations in a scratch file beside it, the Blueprint when the release has one. */
async function liveChangeSet(quest: string, product: string, version: string, ops: ChangeSetOp[], opts: { dryRun: boolean; expectedRevision?: string }): Promise<ChangeSetRun> {
    const { productFolders } = require('./releaseCandidatesLive') as typeof import('./releaseCandidatesLive');
    const f = productFolders(quest, product);
    if (!f) { return { ok: false, code: 'noSpecification', error: `${product} has no product folder.` }; }
    const spec = require('./spec-release-tools') as typeof import('./spec-release-tools');
    const folder = path.join(f.releasesDir, version);
    const prm = spec.releasePrmOf(folder, product);
    if (!prm) { return { ok: false, code: 'prmMissing', error: `${product}@${version} has no PRM.` }; }
    const docs = path.join(folder, 'documents');
    const blueprint = fs.existsSync(docs) ? fs.readdirSync(docs).find((n) => /\.sbp\.tomspecs\.yaml$/.test(n)) : undefined;
    const opsFile = path.join(folder, `.change-set-ops-${process.pid}-${Date.now()}.json`);
    fs.writeFileSync(opsFile, JSON.stringify(ops));
    try {
        const args = ['--prm', prm, '--ops', opsFile, ...(blueprint ? ['--blueprint', path.join(docs, blueprint)] : []), ...(opts.dryRun ? ['--dry-run'] : []), ...(opts.expectedRevision ? ['--expected-revision', opts.expectedRevision] : []), '--json'];
        const { runSpecRelease, readSpecJsonRun } = require('../services/spec-checks') as typeof import('../services/spec-checks');
        const run = readSpecJsonRun('change-set', await runSpecRelease('change-set', args, { cwd: f.specRoot }));
        if ((run.outcome === 'clean' || run.outcome === 'findings') && run.json) {
            const j = run.json as { applied?: boolean; revision?: string; ops?: Array<Record<string, unknown>> };
            return {
                ok: true, applied: j.applied === true, ...(j.revision ? { revision: j.revision } : {}),
                ops: (j.ops ?? []).map((o) => ({
                    index: Number(o.index), op: String(o.op), item: (o.item as string | null) ?? null, status: (o.status as string | null) ?? null,
                    confirm: Array.isArray(o.confirm) ? o.confirm.map(String) : [], refused: (o.refused as { code: string; message: string } | null) ?? null,
                })),
            };
        }
        const refused = run.refused as { code?: string; message?: string } | undefined;
        return { ok: false, code: refused?.code ?? run.outcome, error: refused?.message ?? (run.stderr.join('\n') || `tomspecs :spec-change-set ended ${run.outcome}`) };
    } finally {
        fs.rmSync(opsFile, { force: true });
    }
}

/** The picker the asks go through (`tomAi_askUserPicker`: logged to the Q&A journal, no timeout). */
async function livePick(title: string, items: Array<{ id: string; label: string }>, many: boolean): Promise<string[]> {
    const { ASK_USER_PICKER_TOOL } = require('./user-interaction-tools') as typeof import('./user-interaction-tools');
    const text = await ASK_USER_PICKER_TOOL.execute({ title, prompt: title, items: items.map((i) => ({ label: i.label, value: i.id })), canPickMany: many, matchOnDescription: false });
    try {
        const answer = JSON.parse(String(text)) as { selected?: { value: string } | Array<{ value: string }> | null };
        const s = answer.selected;
        return !s ? [] : Array.isArray(s) ? s.map((x) => x.value) : [s.value];
    } catch { return []; }
}

/** The live planning ports. */
export function livePlanningPorts(): PlanningPorts {
    const { liveCandidatePorts, productFolders } = require('./releaseCandidatesLive') as typeof import('./releaseCandidatesLive');
    return {
        candidates: liveCandidatePorts(),
        hasSpecification: (quest, product) => !!productFolders(quest, product),
        readPrm: livePrm,
        changeSet: liveChangeSet,
        askConfirm: (question, items) => livePick(question, items, true),
    };
}

/**
 * The caller of a tool: an agent, in the window's quest; `planningStep` in the `planning` run, or in a release run
 * (`rel-…`) whose release todo's tom_specs position is at the step `planning`.
 */
export function liveCaller(): PlanningCaller {
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    const quest = WsPaths.getWorkspaceQuestId() || 'default';
    let run: string | undefined;
    try { run = (require('../services/queueRoleContext') as typeof import('../services/queueRoleContext')).currentQueueRole()?.run; } catch { /* outside the queue */ }
    let planningStep = run === 'planning';
    if (!planningStep && run?.startsWith('rel-')) {
        try {
            const { liveTodoResolver } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
            const rel = liveTodoResolver().liveEntries(quest).find((t) => t.entry.group_kind === 'release'
                && (t.entry.processes as Array<{ run?: string }> | undefined)?.some((p) => p.run === run));
            planningStep = /"step":"planning"/.test(JSON.stringify(rel?.entry.processes ?? []));
        } catch { /* no release todo: not its planning step */ }
    }
    return { actor: 'agent', quest, planningStep };
}

function liveDeps(): PlanningToolDeps {
    return {
        ports: livePlanningPorts(),
        caller: liveCaller,
        confirmWrite: async (summary) => (await livePick(`Let the release planning tool ${summary}?`, [{ id: 'yes', label: 'Write it' }, { id: 'no', label: 'Do not write' }], false))[0] === 'yes',
    };
}

// ---------------------------------------------------------------------------
// The tools
// ---------------------------------------------------------------------------

const PRODUCT = { type: 'string', description: 'The product: its id, or `<product>@<quest>`.' };
const RELEASE = { type: 'string', description: 'The release, `<product>@<major>.<minor>.<patch>`.' };

export const PROPOSE_CHANGE_ITEM_TOOL: SharedToolDefinition<Partial<ProposeInput>> = {
    name: 'tomAi_proposeChangeItem',
    displayName: 'Propose Change Item',
    description:
        'Add a candidate to a product\'s candidates group (created on first use): `todo` — an own todo of the product\'s quest (accepted, category B) '
        + 'or another quest\'s todo `<quest>/<id>` (a pointer in the candidates file; proposed, category A) —, or `title` + `text` (a todo filed in the '
        + 'provider\'s candidates file, a pointer to it in your quest; proposed, A; from the product\'s own quest accepted, B), with `body` and '
        + '`body_type` (an interface extract: `application/vnd.tom.tomspecs.fragment+yaml`). `category` (A–F), `rootCause` (F only), `reason`, '
        + '`neededBy {release, byContract?, byImplementation?}`. Answers the candidate id, where its record lives, its flow. Refused: `unknownProduct`, '
        + '`alreadyCandidate`, `otherProduct`, `changeItem`, `pointerToPointer`, `rootCauseWithoutF`, `refDeleted`, `idRefused`. An ask you confirm '
        + 'outside the planning run and a release run\'s planning step (`declined`).',
    tags: ['release', 'planning', 'todos', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['product'],
        properties: {
            product: PRODUCT,
            todo: { type: 'string', description: 'An existing todo: `<quest>/<id>`, or an id of your quest.' },
            title: { type: 'string' },
            text: { type: 'string', description: 'What is needed and why (with its DONE WHEN).' },
            category: { type: 'string', enum: ['A', 'B', 'C', 'D', 'E', 'F'] },
            rootCause: { type: 'string', description: 'Category F only.' },
            reason: { type: 'string' },
            neededBy: { type: 'object', description: '`{release, byContract?, byImplementation?}`: the requesting release and its dates (phases).' },
            body: { description: 'The request\'s body, e.g. the interface extract.' },
            body_type: { type: 'string', description: 'The body\'s MIME type.' },
        },
    },
    execute: async (input) => proposeChangeItemImpl(liveDeps(), input ?? {}),
};

export const DECIDE_CANDIDATE_TOOL: SharedToolDefinition<Partial<DecideInput>> = {
    name: 'tomAi_decideCandidate',
    displayName: 'Decide Candidate',
    description:
        'Decide a proposed candidate of a product as INCOMING REQUESTS does: `decision: accept` (agents may accept a request for consideration), '
        + '`refuse` (always the user\'s: an agent\'s is refused, `userOnly`; the reason goes to the notes) or `recommendRefuse` (an agent\'s '
        + 'recommendation, written to the notes and the candidate\'s data, shown in INCOMING REQUESTS). `candidate`: its id in the product\'s quest, or '
        + 'the record `<quest>/<id>`. The requester\'s tracking flow follows. Refused: `notACandidate`, `notProposed`, `missingReason`. An ask you '
        + 'confirm outside the planning run and a release run\'s planning step.',
    tags: ['release', 'planning', 'todos', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['product', 'candidate', 'decision'],
        properties: {
            product: PRODUCT,
            candidate: { type: 'string' },
            decision: { type: 'string', enum: ['accept', 'refuse', 'recommendRefuse'] },
            reason: { type: 'string' },
        },
    },
    execute: async (input) => decideCandidateImpl(liveDeps(), input ?? {}),
};

export const PLAN_RELEASE_CANDIDATES_TOOL: SharedToolDefinition<{ product?: string; release?: string }> = {
    name: 'tomAi_planReleaseCandidates',
    displayName: 'Plan Release Candidates',
    description:
        'The candidates of a product — own todos, requests, stage and deferred groups and their features, the change sets\' members — each with its '
        + 'holder, record, flow, category and data; with `release`, whether that release can take it now (`canTake`) and why not (`why`: the kind '
        + 'refuses the category, blocked — naming what blocks it —, in another release, not accepted), the items to confirm in the planning review '
        + '(`confirm`: `fixSized` for an A item of a patch, `urgent` for every item of an emergency) listed in `flagged`. Read-only.',
    tags: ['release', 'planning', 'todos', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        required: ['product'],
        properties: { product: PRODUCT, release: RELEASE },
    },
    execute: async (input) => planReleaseCandidatesImpl(liveDeps(), input ?? {}),
};

export const PLAN_CHANGE_SET_TOOL: SharedToolDefinition<Partial<PlanChangeSetInput>> = {
    name: 'tomAi_planChangeSet',
    displayName: 'Plan Change Set',
    description:
        'Plan a release\'s change set, all or nothing: `add [{todo, category?}]` (a stage group: its open features as C items), `remove [{todo, reason?}]`, '
        + '`move [{todo, to, reason?}]` (to a planned release), `confirm [todo]`; each item answered with its `CI` id and status or its refusal. A take '
        + 'checks the kind\'s categories, a C feature not blocked, no other release, the flow accepted, the release open. A release in work writes the '
        + 'PRM item (`:spec-change-set`) and `change_item` together; a planned release moves the todo into its change-set group; a product without a '
        + 'specification counts `CHI-ITEM-<n>`. **An agent\'s add never takes:** proposed in the PRM, else `proposedFor`; `confirm` asks you. Removing or '
        + 'moving an item from `specified` on (a drop or a move) asks you (`needsUser` when you do not decide it). An ask you confirm outside the planning '
        + 'run and a release run\'s planning step. Details: doc/llm_tools.md § 10.',
    tags: ['release', 'planning', 'todos', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['release'],
        properties: {
            release: RELEASE,
            add: { type: 'array', items: { type: 'object' }, description: '`[{todo, category?}]`.' },
            remove: { type: 'array', items: { type: 'object' }, description: '`[{todo, reason?}]` (a reason for a drop).' },
            move: { type: 'array', items: { type: 'object' }, description: '`[{todo, to, reason?}]`.' },
            confirm: { type: 'array', items: { type: 'string' }, description: 'Proposals to take; asks you.' },
        },
    },
    execute: async (input) => planChangeSetImpl(liveDeps(), input ?? {}),
};

export const RELEASE_PLANNING_TOOLS_LIST = [PROPOSE_CHANGE_ITEM_TOOL, DECIDE_CANDIDATE_TOOL, PLAN_RELEASE_CANDIDATES_TOOL, PLAN_CHANGE_SET_TOOL];
