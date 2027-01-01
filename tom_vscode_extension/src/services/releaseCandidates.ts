/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The candidates write path (release_cycles 08a_rcy1, part *part-planning*): the one writer of a product's candidates
 * group, its members, its stage and deferred groups, its change-set groups and the candidate flow. The planning tools,
 * RELEASE PLANNING, INCOMING REQUESTS and the todo panel all write through it.
 *
 * - **The candidates file:** each quest's candidates live in `candidates.<quest>.todo.yaml` in the quest folder, a
 *   live todo file like the others (its `-archived` / `-deleted` siblings follow utils/todoArchiveNames.ts).
 * - **The candidates group** ({@link ensureCandidatesGroup}): one per product, `group_kind: candidates` and `product`,
 *   id `cand_<date code>-<product>`, created on first use and found by `group_kind` and `product`, never by id.
 * - **Its members:** an own todo (only the membership written, the record stays where it is; flow `accepted`), a
 *   request as another quest's existing todo (a pointer `{id, ref}` in the candidates file; flow `proposed`), a request
 *   as text (a todo filed in the provider's candidates file, a pointer to it in the requester's own todo file; flow
 *   `proposed`), and the stage and deferred groups of the specification's open scope ({@link ensureStageGroup},
 *   {@link ensureDeferredGroup}, found by `source`). A todo is a member of at most one candidates group, directly or
 *   through a nested group.
 * - **The candidate flow** `candidate@<product>` (`_ai/processes/candidate/candidate.flow.yaml`) on every member's
 *   record; its `variables` hold the candidate's data: `category`, `reason`, `rootCause` (F only), `neededByRelease`,
 *   `neededByContract`, `neededByImplementation`, `requesterQuest`, `requesterRelease`, `source` (an accepted issue's) and, while it is in a change
 *   set, `fromGroup` (the stage or deferred group it came from). A request's record carries the requester's tracking
 *   flow `tracking@<requester quest>` too, moved along with the candidate flow ({@link setCandidateFlow}). The core
 *   status follows the candidate flow alone: `proposed` and `accepted` are `not-started`, `refused` and `withdrawn`
 *   `cancelled`; the tracking flow is the requester's view and never moves it.
 * - **Change-set groups:** a release's change set while it is planned or in work, `group_kind: change_set` and
 *   `release`, id `chs_<date code>-<product>-<x>-<y>-<z>`, a member of the product's candidates group until the
 *   release is released (TD-61). A planned release gets its `PRM` in the product's release folder at once (TD-64),
 *   through {@link CandidatePorts.planned}; a product without a specification has the change-set group alone.
 *
 * Every operation is checked before anything is written and answers `{ok: false, code, error}` when refused. The
 * writes go through the todo writers (managers/questTodoManager.ts), which re-read the file before each write and raise
 * the todo's `on_event` items.
 *
 * vscode-free: everything goes through {@link CandidatePorts}. Tested in `__tests__/releaseCandidates.test.ts`.
 */

import { allowedTransition, applyTransition, isEndStatus, type FlowActor, type FlowFacet } from '../utils/processFlowFacet';
import { entryOf, withEntry } from '../utils/processItem';
import { qualifyMember, type LocatedTodo, type TodoResolver } from '../utils/todoResolver';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';

export const CANDIDATE_FLOW = 'candidate';
export const TRACKING_FLOW = 'tracking';
export const CANDIDATE_CATEGORIES = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
export type CandidateCategory = (typeof CANDIDATE_CATEGORIES)[number];
/** The kinds a planned release may have (an emergency and the initial development are never planned). */
export const PLANNED_RELEASE_KINDS = ['patch', 'minor', 'major'] as const;

/** The quest's candidates file. */
export const candidatesFileName = (quest: string): string => `candidates.${quest}.todo.yaml`;

/** A planned release's `PRM`, as the live port writes it (`<product folder>/releases/<version>/`). */
export interface PlannedReleasePorts {
    /** Write the planned `PRM` (status `planned`); `file` undefined for a product without a specification. */
    createPrm(input: { quest: string; product: string; version: string; kind: string; line?: string; base?: string }): Promise<{ ok: true; file?: string } | { ok: false; code: string; error: string }>;
    /** Remove the planned `PRM` written by {@link createPrm} (the undo, and an abandoned planned release). */
    removePrm(input: { quest: string; product: string; version: string }): void;
    /** Whether the release has a folder (planned or started) or a release todo already. */
    releaseExists(input: { quest: string; product: string; version: string }): boolean;
}

export interface CandidatePorts {
    /** A resolver over the todo files as they are now (read again for every operation). */
    resolver(): TodoResolver;
    /** Every quest. */
    quests(): string[];
    /** The product ids of a quest's record. */
    productsOf(quest: string): string[];
    /** The date code of new ids (tomAi_generateIdPrefix's). */
    dateCode(): string;
    /** Why `id` cannot be a todo id, or undefined (the todo schema's id rule). */
    idRefusal?(id: string): string | undefined;
    /** Create `todo` in the file `fileName` of the quest's folder. */
    create(quest: string, fileName: string, todo: Record<string, unknown>): void;
    /** Write `fields` to the todo `quest`/`id` (null clears a field). */
    update(quest: string, id: string, fields: Record<string, unknown>): void;
    /** Delete the todo `quest`/`id` recoverably (moved to its file's `-deleted` sibling). */
    remove(quest: string, id: string): void;
    /** The flow facet of a state-only process (`candidate`, `tracking`). */
    facetOf(flow: string): FlowFacet | undefined;
    /** `YYYY-MM-DDTHH:MM:SS±HH:MM`, now. */
    now(): string;
    /** The planned releases' `PRM`s; without it a planned release is refused. */
    planned?: PlannedReleasePorts;
}

export type CandidateRefusal = { ok: false; code: string; error: string };
const refuse = (code: string, error: string): CandidateRefusal => ({ ok: false, code, error });
const isRefusal = (x: unknown): x is CandidateRefusal => !!x && typeof x === 'object' && (x as CandidateRefusal).ok === false;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const isGroupEntry = (e: Record<string, unknown>): boolean => e.status === 'group' || list(e.comprised_of).length > 0;
const RELEASE = /^([a-z][a-z0-9_]*)@(\d+)\.(\d+)\.(\d+)$/;
const ref = (t: LocatedTodo): string => `${t.quest}/${String(t.entry.id)}`;
const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'item';

// ---------------------------------------------------------------------------
// Products and the candidates group
// ---------------------------------------------------------------------------

export interface ProductOfQuest {
    quest: string;
    product: string;
}

/** `<product>@<quest>`, or a bare product id (the quest whose record lists it). */
export function resolveCandidateProduct(ports: CandidatePorts, productRef: string): ProductOfQuest | CandidateRefusal {
    const m = /^([a-z][a-z0-9_]*)(?:@([A-Za-z0-9_][A-Za-z0-9_.-]*))?$/.exec((productRef ?? '').trim());
    if (!m) { return refuse('unknownProduct', `"${productRef}" is no product: write <product>@<quest> or a product id.`); }
    const [, product, quest] = m;
    if (quest) {
        return ports.productsOf(quest).includes(product) ? { quest, product } : refuse('unknownProduct', `Quest ${quest} has no product "${product}".`);
    }
    const quests = ports.quests().filter((q) => ports.productsOf(q).includes(product));
    if (!quests.length) { return refuse('unknownProduct', `No quest record lists the product "${product}".`); }
    if (quests.length > 1) { return refuse('ambiguousProduct', `The product "${product}" is listed by ${quests.join(', ')}: write <product>@<quest>.`); }
    return { quest: quests[0], product };
}

/** The live candidates group of `product` in `quest`. */
export function findCandidatesGroup(resolver: TodoResolver, quest: string, product: string): LocatedTodo | undefined {
    return resolver.liveEntries(quest).find((t) => t.entry.group_kind === 'candidates' && t.entry.product === product);
}

/** The candidates group of `productRef`, created on first use (see the module comment). */
export function ensureCandidatesGroup(ports: CandidatePorts, productRef: string): { ok: true; quest: string; product: string; id: string; created: boolean } | CandidateRefusal {
    const p = resolveCandidateProduct(ports, productRef);
    if (isRefusal(p)) { return p; }
    const found = findCandidatesGroup(ports.resolver(), p.quest, p.product);
    if (found) { return { ok: true, ...p, id: String(found.entry.id), created: false }; }
    const id = `cand_${ports.dateCode()}-${p.product.replace(/_/g, '-')}`;
    const why = idProblem(ports, p.quest, id);
    if (why) { return refuse('idRefused', why); }
    ports.create(p.quest, candidatesFileName(p.quest), {
        id, title: `Candidates of \`${p.product}\``, status: 'group', group_kind: 'candidates', product: p.product, comprised_of: [],
        description: `Everything a release of ${p.product}@${p.quest} might take, waiting for planning: own todos, requests of other quests, the features of the specification's open scope (stage and deferred groups) and the change sets of the planned releases. Written by the candidates write path only; readers find it by group_kind and product.`,
    });
    return { ok: true, ...p, id, created: true };
}

function idProblem(ports: CandidatePorts, quest: string, id: string): string | undefined {
    return ports.idRefusal?.(id) ?? (ports.resolver().find(quest, id) ? `quest ${quest} has a todo ${id} already` : undefined);
}

// ---------------------------------------------------------------------------
// The candidates index
// ---------------------------------------------------------------------------

/** One member of a candidates group, at any depth. */
export interface CandidateMembership {
    /** The candidates group it belongs to. */
    candidates: LocatedTodo;
    product: string;
    /** The group whose `comprised_of` lists it (the candidates group, a stage, deferred or change-set group). */
    holder: LocatedTodo;
    /** The entry as `comprised_of` writes it. */
    member: string;
    /** `<quest>/<id>` of the entry the member names (a pointer, or the record itself). */
    entryRef: string;
    /** The record, when it resolves. */
    record?: LocatedTodo;
    /** `refMissing`, `refDeleted`, `refToRef`, … of the resolution; `refArchived` for a record in an `-archived` file. */
    problems: string[];
}

/** Every member of every candidates group, nested groups walked (each record once per candidates group). */
export function candidateMemberships(resolver: TodoResolver, quests: readonly string[]): CandidateMembership[] {
    const out: CandidateMembership[] = [];
    for (const quest of quests) {
        for (const group of resolver.liveEntries(quest).filter((t) => t.entry.group_kind === 'candidates')) {
            const product = String(group.entry.product ?? '');
            const seen = new Set([ref(group)]);
            const stack: LocatedTodo[] = [group];
            while (stack.length) {
                const holder = stack.pop()!;
                for (const member of list(holder.entry.comprised_of)) {
                    const [mq, mid] = qualifyMember(member, holder.quest);
                    const res = resolver.resolve(mq, mid);
                    const record = res.record;
                    const problems = res.findings.map((f) => f.code as string);
                    if (record?.sibling === 'archived') { problems.push('refArchived'); }
                    out.push({ candidates: group, product, holder, member, entryRef: `${mq}/${mid}`, ...(record ? { record } : {}), problems });
                    if (record && isGroupEntry(record.entry) && !seen.has(ref(record))) {
                        seen.add(ref(record));
                        stack.push(record);
                    }
                }
            }
        }
    }
    return out;
}

/** The membership of the todo `quest`/`id` (its entry or its record) in any candidates group. */
export function membershipOf(all: readonly CandidateMembership[], resolver: TodoResolver, quest: string, id: string): CandidateMembership | undefined {
    const asked = `${quest}/${id}`;
    const record = resolver.resolve(quest, id).record;
    const recordRef = record ? ref(record) : undefined;
    return all.find((m) => m.entryRef === asked || (!!recordRef && !!m.record && ref(m.record) === recordRef));
}

// ---------------------------------------------------------------------------
// The candidate's data
// ---------------------------------------------------------------------------

export interface NeededBy {
    release: string;
    byContract?: string;
    byImplementation?: string;
}

export interface CandidateData {
    category?: string;
    reason?: string;
    rootCause?: string;
    neededBy?: NeededBy;
    /** Where the candidate comes from (an accepted issue: `issue:<owner>/<repo>#<n>`). */
    source?: string;
}

/** The flow entry's `variables` from `data`, or the refusal of a wrong category, root cause or needed-by release. */
function candidateVariables(data: CandidateData, defaultCategory: CandidateCategory, requester?: { quest: string; release?: string }): Record<string, string> | CandidateRefusal {
    const category = str(data.category) ?? defaultCategory;
    if (!(CANDIDATE_CATEGORIES as readonly string[]).includes(category)) {
        return refuse('invalidCategory', `"${category}" is no category: ${CANDIDATE_CATEGORIES.join(', ')}.`);
    }
    if (str(data.rootCause) && category !== 'F') {
        return refuse('rootCauseWithoutF', `A root cause is given for a defect (category F) only, not for category ${category}.`);
    }
    if (data.neededBy && !/^[a-z][a-z0-9_]*@\d+\.\d+\.\d+$/.test(String(data.neededBy.release ?? ''))) {
        return refuse('invalidNeededBy', `\`neededBy.release\` must be a release, <product>@<x.y.z>: "${String(data.neededBy.release ?? '')}".`);
    }
    return {
        category,
        ...(str(data.reason) ? { reason: str(data.reason)! } : {}),
        ...(str(data.rootCause) ? { rootCause: str(data.rootCause)! } : {}),
        ...(str(data.source) ? { source: str(data.source)! } : {}),
        ...(data.neededBy ? { neededByRelease: data.neededBy.release } : {}),
        ...(str(data.neededBy?.byContract) ? { neededByContract: str(data.neededBy?.byContract)! } : {}),
        ...(str(data.neededBy?.byImplementation) ? { neededByImplementation: str(data.neededBy?.byImplementation)! } : {}),
        ...(requester ? { requesterQuest: requester.quest } : {}),
        ...(requester?.release ? { requesterRelease: requester.release } : {}),
    };
}

function flowEntry(process: string, owner: string, status: string, by: FlowActor, at: string, variables?: Record<string, string>): TodoProcessEntry {
    return { process, owner, status, history: [{ status, at, by }], ...(variables && Object.keys(variables).length ? { variables } : {}) };
}

/** Why the record may not become a candidate of `product`, or undefined. */
function candidateRefusal(all: readonly CandidateMembership[], resolver: TodoResolver, record: LocatedTodo, product: string): CandidateRefusal | undefined {
    const e = record.entry;
    const held = membershipOf(all, resolver, record.quest, String(e.id));
    if (held) {
        return held.product === product
            ? refuse('alreadyCandidate', `${ref(record)} is a candidate of ${product} already (in ${ref(held.holder)}).`)
            : refuse('otherProduct', `${ref(record)} is a candidate of the product ${held.product} (in ${ref(held.candidates)}): a todo belongs to one product's candidates group only.`);
    }
    if (str(e.change_item)) { return refuse('changeItem', `${ref(record)} is the change item ${String(e.change_item)} already.`); }
    if (str(e.group_kind)) { return refuse('notACandidate', `${ref(record)} is a ${String(e.group_kind)} group: it cannot be a candidate.`); }
    if (str(e.product) && e.product !== product) { return refuse('otherProduct', `${ref(record)} is a todo of the product ${String(e.product)}, not ${product}.`); }
    if (record.sibling !== 'live') { return refuse('refDeleted', `${ref(record)} is in ${record.fileName}: only a live todo becomes a candidate.`); }
    return undefined;
}

// ---------------------------------------------------------------------------
// Adding members
// ---------------------------------------------------------------------------

export type AddCandidateResult = { ok: true; quest: string; product: string; group: string; candidate: string; record: string; flow: string; created?: string[] } | CandidateRefusal;

export interface AddOwnTodoInput extends CandidateData {
    product: string;
    /** A todo of the product's quest. */
    todo: string;
    by?: FlowActor;
}

/** An own todo of the product's quest becomes a candidate: the membership and the flow `accepted` (category B). */
export function addOwnTodo(ports: CandidatePorts, input: AddOwnTodoInput): AddCandidateResult {
    const p = resolveCandidateProduct(ports, input.product);
    if (isRefusal(p)) { return p; }
    const r = ports.resolver();
    const entry = r.find(p.quest, input.todo);
    if (!entry || entry.sibling !== 'live') { return refuse('unknownTodo', `Quest ${p.quest} has no live todo "${input.todo}".`); }
    if (typeof entry.entry.ref === 'string') {
        return refuse('pointerEntry', `${ref(entry)} is a reference entry to ${String(entry.entry.ref)}: propose its record as a request (addRequestPointer).`);
    }
    const why = candidateRefusal(candidateMemberships(r, ports.quests()), r, entry, p.product);
    if (why) { return why; }
    const variables = candidateVariables(input, 'B');
    if (isRefusal(variables)) { return variables; }
    const group = ensureCandidatesGroup(ports, `${p.product}@${p.quest}`);
    if (isRefusal(group)) { return group; }
    const entryNow = flowEntry(CANDIDATE_FLOW, p.product, 'accepted', input.by ?? 'tool', ports.now(), variables);
    appendMember(ports, p.quest, group.id, input.todo);
    ports.update(p.quest, input.todo, { processes: withEntry(entry.entry.processes as TodoProcessEntry[] | undefined, entryNow) });
    return { ok: true, quest: p.quest, product: p.product, group: group.id, candidate: input.todo, record: ref(entry), flow: 'accepted' };
}

export interface RequestInput extends CandidateData {
    product: string;
    /** The requesting quest and release. */
    requester: { quest: string; release?: string };
    by?: FlowActor;
}

export interface AddRequestPointerInput extends RequestInput {
    /** The requester's existing todo, `<quest>/<id>`. */
    todo: string;
}

/**
 * A request as another quest's existing todo: a pointer in the provider's candidates file, a member of the group; the
 * record gets the candidate flow `proposed` (category A) and the requester's tracking flow `filed`.
 */
export function addRequestPointer(ports: CandidatePorts, input: AddRequestPointerInput): AddCandidateResult {
    const p = resolveCandidateProduct(ports, input.product);
    if (isRefusal(p)) { return p; }
    const slash = (input.todo ?? '').indexOf('/');
    if (slash < 1) { return refuse('unknownTodo', `Name the requester's todo as <quest>/<id>: "${input.todo}".`); }
    const [tq, tid] = [input.todo.slice(0, slash), input.todo.slice(slash + 1)];
    if (tq === p.quest) { return refuse('ownTodo', `${input.todo} is a todo of the product's own quest: add it as an own todo (addOwnTodo).`); }
    const r = ports.resolver();
    const target = r.find(tq, tid);
    if (!target) { return refuse('unknownTodo', `Quest ${tq} has no todo "${tid}".`); }
    if (typeof target.entry.ref === 'string') {
        return refuse('pointerToPointer', `${input.todo} is itself a reference entry to ${String(target.entry.ref)}: a pointer names a record; propose ${String(target.entry.ref)}.`);
    }
    if (target.sibling !== 'live') { return refuse('refDeleted', `${input.todo} is in ${target.fileName}: only a live todo is proposed.`); }
    const why = candidateRefusal(candidateMemberships(r, ports.quests()), r, target, p.product);
    if (why) { return why; }
    if (r.find(p.quest, tid)) { return refuse('idTaken', `Quest ${p.quest} has a todo ${tid} already: the pointer to ${input.todo} cannot take its id.`); }
    const variables = candidateVariables(input, 'A', { quest: input.requester?.quest ?? tq, release: input.requester?.release });
    if (isRefusal(variables)) { return variables; }
    const group = ensureCandidatesGroup(ports, `${p.product}@${p.quest}`);
    if (isRefusal(group)) { return group; }
    const at = ports.now();
    const by = input.by ?? 'tool';
    ports.create(p.quest, candidatesFileName(p.quest), { id: tid, ref: input.todo });
    appendMember(ports, p.quest, group.id, tid);
    let processes = withEntry(target.entry.processes as TodoProcessEntry[] | undefined, flowEntry(CANDIDATE_FLOW, p.product, 'proposed', by, at, variables));
    processes = withEntry(processes, flowEntry(TRACKING_FLOW, input.requester?.quest ?? tq, 'filed', by, at));
    ports.update(tq, tid, { processes });
    return { ok: true, quest: p.quest, product: p.product, group: group.id, candidate: tid, record: input.todo, flow: 'proposed', created: [`${p.quest}/${tid}`] };
}

export interface AddRequestTextInput extends RequestInput {
    title: string;
    text: string;
    /** The body (for a TomSpecs requester the interface extract) and its MIME type. */
    body?: unknown;
    body_type?: string;
    /** More keys of the filed todo (an accepted issue's correlation ids: `origin_correlation_id`, `internal_correlation_id`). */
    extra?: Record<string, unknown>;
}

/**
 * A request as text: a todo filed in the provider's candidates file (flow `proposed`, category A, the requester's
 * tracking flow `filed`), a member of the group, and a pointer to it in the requester's own todo file. From the
 * product's own quest it is an own todo: flow `accepted`, category B, no pointer, no tracking.
 */
export function addRequestText(ports: CandidatePorts, input: AddRequestTextInput): AddCandidateResult {
    const p = resolveCandidateProduct(ports, input.product);
    if (isRefusal(p)) { return p; }
    if (!str(input.title)) { return refuse('missingTitle', 'Give the request a title.'); }
    if (!str(input.text)) { return refuse('missingText', 'Give the request its text: what is needed and why.'); }
    if (input.body !== undefined && !str(input.body_type)) { return refuse('missingBodyType', '`body` needs its `body_type` (a MIME type).'); }
    const requester = input.requester?.quest ?? p.quest;
    const own = requester === p.quest;
    const variables = candidateVariables(input, own ? 'B' : 'A', own ? undefined : { quest: requester, release: input.requester?.release });
    if (isRefusal(variables)) { return variables; }
    const id = `req_${ports.dateCode()}-${slug(input.title)}`;
    const r = ports.resolver();
    const taken = idProblem(ports, p.quest, id) ?? (!own && r.find(requester, id) ? `quest ${requester} has a todo ${id} already` : undefined);
    if (taken) { return refuse('idRefused', taken); }
    const group = ensureCandidatesGroup(ports, `${p.product}@${p.quest}`);
    if (isRefusal(group)) { return group; }
    const at = ports.now();
    const by = input.by ?? 'tool';
    let processes = [flowEntry(CANDIDATE_FLOW, p.product, own ? 'accepted' : 'proposed', by, at, variables)];
    if (!own) { processes = withEntry(processes, flowEntry(TRACKING_FLOW, requester, 'filed', by, at)); }
    ports.create(p.quest, candidatesFileName(p.quest), {
        ...(input.extra ?? {}),
        id, title: input.title.trim(), status: 'not-started', product: p.product, description: input.text.trim(), processes,
        ...(input.body !== undefined ? { body: input.body, body_type: input.body_type } : {}),
    });
    appendMember(ports, p.quest, group.id, id);
    const created = [`${p.quest}/${id}`];
    if (!own) {
        ports.create(requester, `todos.${requester}.todo.yaml`, { id, ref: `${p.quest}/${id}` });
        created.push(`${requester}/${id}`);
    }
    return { ok: true, quest: p.quest, product: p.product, group: group.id, candidate: id, record: `${p.quest}/${id}`, flow: own ? 'accepted' : 'proposed', created };
}

function appendMember(ports: CandidatePorts, quest: string, groupId: string, member: string): void {
    const group = ports.resolver().find(quest, groupId);
    ports.update(quest, groupId, { comprised_of: [...list(group?.entry.comprised_of), member] });
}

// ---------------------------------------------------------------------------
// Stage and deferred groups
// ---------------------------------------------------------------------------

export interface StageGroupInput {
    product: string;
    /** The Blueprint's path, as `source` names it. */
    blueprint: string;
    stage: string;
    title?: string;
    /**
     * As the candidates sync's plan gives them (candwrite1): written as given, so the next sync finds the group as it
     * planned it and plans nothing. Without them the defaults below.
     */
    source?: string;
    description?: string;
}

/**
 * The stage group of `input.stage`, created on first use and found again by its `source` (default
 * `tomspecs:<blueprint>#<stage>`).
 */
export function ensureStageGroup(ports: CandidatePorts, input: StageGroupInput): { ok: true; quest: string; id: string; created: boolean } | CandidateRefusal {
    if (!str(input.blueprint) || !str(input.stage)) { return refuse('missingSource', 'A stage group needs the Blueprint path and the stage id.'); }
    return ensureScopeGroup(ports, input.product, str(input.source) ?? `tomspecs:${input.blueprint.trim()}#${input.stage.trim()}`, 'candstg', slug(input.stage),
        input.title ?? `Stage ${input.stage.trim()}`, str(input.description) ?? `The open features of stage ${input.stage.trim()} of the Solution Blueprint.`);
}

/**
 * The deferred group — every deferred feature —, created on first use and found again by its `source` (the plan's,
 * e.g. `tomspecs:<blueprint>#DFSCP-DEFE-LST`; default `tomspecs:<blueprint>#deferred`).
 */
export function ensureDeferredGroup(ports: CandidatePorts, input: { product: string; blueprint: string; title?: string; source?: string; description?: string }): { ok: true; quest: string; id: string; created: boolean } | CandidateRefusal {
    if (!str(input.blueprint)) { return refuse('missingSource', 'The deferred group needs the Blueprint path.'); }
    return ensureScopeGroup(ports, input.product, str(input.source) ?? `tomspecs:${input.blueprint.trim()}#deferred`, 'canddef', 'deferred',
        input.title ?? 'Deferred features', str(input.description) ?? 'The deferred features of the Solution Blueprint.');
}

/** Whether a group is the deferred group: its source's anchor is `deferred` or the Blueprint's deferred list (`DFSCP-…`). */
export function isDeferredGroupSource(source: unknown): boolean {
    const anchor = String(source ?? '').split('#').pop() ?? '';
    return String(source ?? '').startsWith('tomspecs:') && (anchor === 'deferred' || anchor.startsWith('DFSCP-'));
}

function ensureScopeGroup(ports: CandidatePorts, productRef: string, source: string, stem: string, tail: string, title: string, description: string): { ok: true; quest: string; id: string; created: boolean } | CandidateRefusal {
    const group = ensureCandidatesGroup(ports, productRef);
    if (isRefusal(group)) { return group; }
    const r = ports.resolver();
    const found = r.liveEntries(group.quest).find((t) => t.entry.source === source && isGroupEntry(t.entry));
    if (found) { return { ok: true, quest: group.quest, id: String(found.entry.id), created: false }; }
    const id = `${stem}_${ports.dateCode()}-${tail}`;
    const why = idProblem(ports, group.quest, id);
    if (why) { return refuse('idRefused', why); }
    ports.create(group.quest, candidatesFileName(group.quest), { id, title, status: 'group', product: group.product, source, comprised_of: [], description });
    appendMember(ports, group.quest, group.id, id);
    return { ok: true, quest: group.quest, id, created: true };
}

// ---------------------------------------------------------------------------
// The candidate flow
// ---------------------------------------------------------------------------

export interface SetCandidateFlowInput {
    product: string;
    /** The candidate: its id in the product's quest (a pointer or a todo), or the record `<quest>/<id>`. */
    todo: string;
    status: string;
    by: FlowActor;
    note?: string;
}

export type SetCandidateFlowResult =
    | { ok: true; record: string; from: string; to: string; coreStatus?: string; tracking?: { from: string; to: string } | { skipped: string } }
    | (CandidateRefusal & { allowed?: string[] });

/** The core status a candidate flow status gives the record. */
export function candidateCoreStatus(facet: FlowFacet, status: string): string {
    return isEndStatus(facet, status) ? facet.endMapping[status] : 'not-started';
}

/** The tracking status that follows a candidate status. */
const TRACKING_FOLLOWS: Record<string, string> = { accepted: 'accepted', refused: 'refused', withdrawn: 'withdrawn', proposed: 'filed' };

/**
 * One transition of the candidate flow `candidate@<product>`, checked against its facet and the actor; the history and
 * the note written, the core status set by the flow ({@link candidateCoreStatus}; an own todo already at work keeps its
 * status unless the flow cancels it), the requester's tracking flow moved along when its facet allows it.
 */
export function setCandidateFlow(ports: CandidatePorts, input: SetCandidateFlowInput): SetCandidateFlowResult {
    const p = resolveCandidateProduct(ports, input.product);
    if (isRefusal(p)) { return p; }
    const facet = ports.facetOf(CANDIDATE_FLOW);
    if (!facet) { return refuse('flowDefinitionMissing', 'The flow `candidate` has no facet (_ai/processes/candidate/candidate.flow.yaml).'); }
    const r = ports.resolver();
    const [q, id] = qualifyMember(input.todo, p.quest);
    const held = membershipOf(candidateMemberships(r, ports.quests()), r, q, id);
    if (!held || held.product !== p.product) { return refuse('notACandidate', `${q}/${id} is no candidate of ${p.product}.`); }
    if (!held.record || held.problems.includes('refDeleted')) { return refuse(held.problems[0] ?? 'refMissing', `The record of ${held.entryRef} does not resolve (${held.problems.join(', ')}).`); }
    const record = held.record;
    const entries = record.entry.processes as TodoProcessEntry[] | undefined;
    const current = entryOf(entries, CANDIDATE_FLOW, p.product) ?? flowEntry(CANDIDATE_FLOW, p.product, facet.start, 'tool', ports.now());
    const from = current.status ?? facet.start;
    const check = allowedTransition(facet, from, input.status, input.by);
    if (!check.ok) { return { ...refuse('transitionRefused', `${check.reason}; nothing was written`), allowed: check.allowed.map((t) => t.to) }; }
    const at = ports.now();
    const moved = applyTransition(facet, current, input.status, input.by, at, input.note);
    let processes = withEntry(entries, moved.entry);
    let tracking: { from: string; to: string } | { skipped: string } | undefined;
    const requester = moved.entry.variables?.requesterQuest;
    const trackingFacet = ports.facetOf(TRACKING_FLOW);
    const trackingEntry = requester ? entryOf(processes, TRACKING_FLOW, requester) : undefined;
    const follow = TRACKING_FOLLOWS[input.status];
    if (trackingEntry && trackingFacet && follow) {
        const tFrom = trackingEntry.status ?? trackingFacet.start;
        if (tFrom === follow) {
            tracking = { skipped: `the tracking flow is ${follow} already` };
        } else if (allowedTransition(trackingFacet, tFrom, follow, 'tool').ok) {
            processes = withEntry(processes, applyTransition(trackingFacet, trackingEntry, follow, 'tool', at).entry);
            tracking = { from: tFrom, to: follow };
        } else {
            tracking = { skipped: `the tracking flow cannot move from ${tFrom} to ${follow}` };
        }
    }
    const core = candidateCoreStatus(facet, input.status);
    const status = String(record.entry.status ?? 'not-started');
    const setCore = !isGroupEntry(record.entry) && core !== status && (core === 'cancelled' || ['not-started', 'cancelled', 'decision-needed'].includes(status));
    const notes = moved.noteLine ? (str(record.entry.notes) ? `${String(record.entry.notes).replace(/\s+$/, '')}\n${moved.noteLine}` : moved.noteLine) : undefined;
    ports.update(record.quest, String(record.entry.id), { processes, ...(setCore ? { status: core } : {}), ...(notes ? { notes } : {}) });
    return { ok: true, record: ref(record), from, to: input.status, ...(setCore ? { coreStatus: core } : {}), ...(tracking ? { tracking } : {}) };
}

// ---------------------------------------------------------------------------
// Change sets
// ---------------------------------------------------------------------------

export function parseRelease(release: string): { product: string; version: string; major: string; minor: string; patch: string } | undefined {
    const m = RELEASE.exec((release ?? '').trim());
    return m ? { product: m[1], version: `${m[2]}.${m[3]}.${m[4]}`, major: m[2], minor: m[3], patch: m[4] } : undefined;
}

/** The change-set group of `release` in the product's quest. */
export function findChangeSetGroup(resolver: TodoResolver, quest: string, release: string): LocatedTodo | undefined {
    return resolver.liveEntries(quest).find((t) => t.entry.group_kind === 'change_set' && t.entry.release === release);
}

type ReleaseContext = { quest: string; product: string; version: string; release: string; changeSet: LocatedTodo; candidates: LocatedTodo };

function releaseContext(ports: CandidatePorts, release: string): ReleaseContext | CandidateRefusal {
    const rel = parseRelease(release);
    if (!rel) { return refuse('invalidRelease', `"${release}" is no release: write <product>@<major>.<minor>.<patch>.`); }
    const p = resolveCandidateProduct(ports, rel.product);
    if (isRefusal(p)) { return p; }
    const r = ports.resolver();
    const candidates = findCandidatesGroup(r, p.quest, p.product);
    const changeSet = findChangeSetGroup(r, p.quest, release.trim());
    if (!candidates || !changeSet) { return refuse('noChangeSet', `The release ${release} has no change-set group: plan it first (createPlannedRelease).`); }
    return { quest: p.quest, product: p.product, version: rel.version, release: release.trim(), changeSet, candidates };
}

/** The membership of `todo` in `ctx`'s candidates group, or a refusal naming where it is instead. */
function memberIn(ports: CandidatePorts, ctx: ReleaseContext, todo: string): CandidateMembership | CandidateRefusal {
    const r = ports.resolver();
    const [q, id] = qualifyMember(todo, ctx.quest);
    const held = membershipOf(candidateMemberships(r, ports.quests()), r, q, id);
    if (!held) { return refuse('notACandidate', `${q}/${id} is no candidate.`); }
    if (held.product !== ctx.product) { return refuse('otherProduct', `${q}/${id} is a candidate of ${held.product}, not of ${ctx.product}.`); }
    return held;
}

function withoutMember(entry: Record<string, unknown>, member: string): Record<string, unknown> {
    const out: Record<string, unknown> = { comprised_of: list(entry.comprised_of).filter((m) => m !== member) };
    if (Array.isArray(entry.phases)) { out.phases = (entry.phases as unknown[]).map((p) => list(p).filter((m) => m !== member)).filter((p) => p.length); }
    return out;
}

/** `member` (as `from`'s `comprised_of` writes it) as `to`'s `comprised_of` writes it. */
function memberFor(member: string, from: LocatedTodo, to: LocatedTodo): string {
    const [q, id] = qualifyMember(member, from.quest);
    return q === to.quest ? id : `${q}/${id}`;
}

function moveMember(ports: CandidatePorts, held: CandidateMembership, to: LocatedTodo): void {
    const written = memberFor(held.member, held.holder, to);
    ports.update(to.quest, String(to.entry.id), { comprised_of: [...list(to.entry.comprised_of), written] });
    const holder = ports.resolver().find(held.holder.quest, String(held.holder.entry.id))!;
    ports.update(held.holder.quest, String(held.holder.entry.id), withoutMember(holder.entry, held.member));
}

function setFromGroup(ports: CandidatePorts, held: CandidateMembership, product: string, fromGroup: string | undefined): void {
    if (!held.record) { return; }
    const record = ports.resolver().find(held.record.quest, String(held.record.entry.id)) ?? held.record;
    setCandidateVariables(ports, record, product, { fromGroup });
}

export type MoveResult = { ok: true; todo: string; from: string; to: string } | CandidateRefusal;

/** Take an accepted candidate into the change set of `release` (from the candidates group or its stage group). */
export function moveToChangeSet(ports: CandidatePorts, input: { release: string; todo: string }): MoveResult {
    const ctx = releaseContext(ports, input.release);
    if (isRefusal(ctx)) { return ctx; }
    const held = memberIn(ports, ctx, input.todo);
    if (isRefusal(held)) { return held; }
    if (held.holder.entry.group_kind === 'change_set') {
        return refuse('inChangeSet', `${held.entryRef} is in the change set of ${String(held.holder.entry.release)} already (moveBetweenChangeSets moves it).`);
    }
    if (!held.record) { return refuse(held.problems[0] ?? 'refMissing', `The record of ${held.entryRef} does not resolve.`); }
    if (isGroupEntry(held.record.entry)) { return refuse('notACandidate', `${held.entryRef} is a group: take its features one by one.`); }
    const flow = entryOf(held.record.entry.processes as TodoProcessEntry[] | undefined, CANDIDATE_FLOW, ctx.product)?.status;
    if (flow !== 'accepted') { return refuse('notAccepted', `${held.entryRef} is ${flow ?? 'without a candidate flow'}: only an accepted candidate is taken.`); }
    moveMember(ports, held, ctx.changeSet);
    if (ref(held.holder) !== ref(ctx.candidates)) { setFromGroup(ports, held, ctx.product, String(held.holder.entry.id)); }
    return { ok: true, todo: held.entryRef, from: ref(held.holder), to: ref(ctx.changeSet) };
}

/** Take a candidate out of its change set, back to the group it came from (its stage group) or the candidates group. */
export function moveBackToCandidates(ports: CandidatePorts, input: { release: string; todo: string }): MoveResult {
    const ctx = releaseContext(ports, input.release);
    if (isRefusal(ctx)) { return ctx; }
    const held = memberIn(ports, ctx, input.todo);
    if (isRefusal(held)) { return held; }
    if (ref(held.holder) !== ref(ctx.changeSet)) { return refuse('notInChangeSet', `${held.entryRef} is not in the change set of ${ctx.release}.`); }
    const fromGroup = held.record ? entryOf(held.record.entry.processes as TodoProcessEntry[] | undefined, CANDIDATE_FLOW, ctx.product)?.variables?.fromGroup : undefined;
    const r = ports.resolver();
    const back = fromGroup ? r.find(ctx.quest, fromGroup) : undefined;
    const inCandidates = back && back.sibling === 'live' && candidateMemberships(r, [ctx.quest]).some((m) => m.record && ref(m.record) === ref(back) && m.product === ctx.product);
    const target = inCandidates ? back! : r.find(ctx.quest, String(ctx.candidates.entry.id))!;
    moveMember(ports, held, target);
    setFromGroup(ports, held, ctx.product, undefined);
    return { ok: true, todo: held.entryRef, from: ref(ctx.changeSet), to: ref(target) };
}

/** Move a candidate from one change set to another release's of the same product. */
export function moveBetweenChangeSets(ports: CandidatePorts, input: { release: string; to: string; todo: string }): MoveResult {
    const ctx = releaseContext(ports, input.release);
    if (isRefusal(ctx)) { return ctx; }
    const target = releaseContext(ports, input.to);
    if (isRefusal(target)) { return target; }
    if (target.product !== ctx.product) { return refuse('otherProduct', `${input.to} is a release of ${target.product}, not of ${ctx.product}.`); }
    if (target.release === ctx.release) { return refuse('sameChangeSet', `${input.todo} is in the change set of ${ctx.release} already.`); }
    const held = memberIn(ports, ctx, input.todo);
    if (isRefusal(held)) { return held; }
    if (ref(held.holder) !== ref(ctx.changeSet)) { return refuse('notInChangeSet', `${held.entryRef} is not in the change set of ${ctx.release}.`); }
    moveMember(ports, held, ports.resolver().find(target.quest, String(target.changeSet.entry.id))!);
    return { ok: true, todo: held.entryRef, from: ref(ctx.changeSet), to: ref(target.changeSet) };
}

// ---------------------------------------------------------------------------
// Planned releases
// ---------------------------------------------------------------------------

export interface PlannedReleaseInput {
    product: string;
    version: string;
    kind: string;
    line?: string;
    /** The base release's version; default the newest released one of the line (the live port's choice). */
    base?: string;
}

export type PlannedReleaseResult = { ok: true; quest: string; release: string; changeSet: string; prm?: string } | CandidateRefusal;

/**
 * A planned release: its `PRM` in the product's release folder (none for a product without a specification) and its
 * change-set group in the candidates group. A failure after the `PRM` was written removes it again.
 */
export async function createPlannedRelease(ports: CandidatePorts, input: PlannedReleaseInput): Promise<PlannedReleaseResult> {
    const p = resolveCandidateProduct(ports, input.product);
    if (isRefusal(p)) { return p; }
    if (!(PLANNED_RELEASE_KINDS as readonly string[]).includes(input.kind)) {
        return refuse('invalidKind', `A planned release is a ${PLANNED_RELEASE_KINDS.join(', ')} release, not "${input.kind}" (an emergency and the initial development are started, never planned).`);
    }
    const rel = parseRelease(`${p.product}@${input.version ?? ''}`);
    if (!rel) { return refuse('invalidRelease', `"${input.version}" is no version: write <major>.<minor>.<patch>.`); }
    const release = `${p.product}@${rel.version}`;
    if (findChangeSetGroup(ports.resolver(), p.quest, release)) { return refuse('changeSetExists', `${release} is planned already: it has a change-set group.`); }
    if (!ports.planned) { return refuse('notSupported', 'Planned releases cannot be written here.'); }
    if (ports.planned.releaseExists({ quest: p.quest, product: p.product, version: rel.version })) {
        return refuse('releaseExists', `${release} has a release folder or a release todo already.`);
    }
    const id = changeSetId(ports, p.product, rel);
    const why = idProblem(ports, p.quest, id);
    if (why) { return refuse('idRefused', why); }
    const prm = await ports.planned.createPrm({ quest: p.quest, product: p.product, version: rel.version, kind: input.kind, ...(input.line ? { line: input.line } : {}), ...(input.base ? { base: input.base } : {}) });
    if (!prm.ok) { return refuse(prm.code, prm.error); }
    try {
        const group = writeChangeSetGroup(ports, p, release, id, input.kind, input.line?.trim() || `${rel.major}.x`);
        if (isRefusal(group)) { throw Object.assign(new Error(group.error), { refusal: group }); }
    } catch (e) {
        ports.planned.removePrm({ quest: p.quest, product: p.product, version: rel.version });
        const refusal = (e as { refusal?: CandidateRefusal }).refusal;
        return refusal ?? refuse('writeFailed', `The change-set group could not be written (${(e as Error).message}); the planned PRM was removed again.`);
    }
    return { ok: true, quest: p.quest, release, changeSet: id, ...(prm.file ? { prm: prm.file } : {}) };
}

function changeSetId(ports: CandidatePorts, product: string, rel: { major: string; minor: string; patch: string }): string {
    return `chs_${ports.dateCode()}-${product.replace(/_/g, '-')}-${rel.major}-${rel.minor}-${rel.patch}`;
}

/** The change-set group written into the candidates group; `source: release-plan:<kind>/<line>` records the kind for a product without a `PRM`. */
function writeChangeSetGroup(ports: CandidatePorts, p: ProductOfQuest, release: string, id: string, kind: string, line: string): { ok: true; id: string } | CandidateRefusal {
    const group = ensureCandidatesGroup(ports, `${p.product}@${p.quest}`);
    if (isRefusal(group)) { return group; }
    ports.create(p.quest, candidatesFileName(p.quest), {
        id, title: `Change set of ${release} (${kind})`, status: 'group', group_kind: 'change_set', release, product: p.product, comprised_of: [],
        source: `release-plan:${kind}/${line}`,
        description: `The change set of the ${kind} release ${release}: the candidates planning takes into it. It stays in the candidates group of ${p.product} until the release is released.`,
    });
    appendMember(ports, p.quest, group.id, id);
    return { ok: true, id };
}

/** The kind and line a change-set group records (`source: release-plan:<kind>/<line>`), when it does. */
export function changeSetPlan(group: Record<string, unknown>): { kind: string; line: string } | undefined {
    const m = /^release-plan:([a-z]+)\/(.+)$/.exec(String(group.source ?? ''));
    return m ? { kind: m[1], line: m[2] } : undefined;
}

/**
 * The change-set group of a release that has none yet (a release started without being planned), in its product's
 * candidates group; the existing one otherwise.
 */
export function ensureChangeSetGroup(ports: CandidatePorts, input: { release: string; kind: string; line?: string }): { ok: true; quest: string; id: string; created: boolean } | CandidateRefusal {
    const rel = parseRelease(input.release);
    if (!rel) { return refuse('invalidRelease', `"${input.release}" is no release: write <product>@<major>.<minor>.<patch>.`); }
    const p = resolveCandidateProduct(ports, rel.product);
    if (isRefusal(p)) { return p; }
    const found = findChangeSetGroup(ports.resolver(), p.quest, input.release.trim());
    if (found) { return { ok: true, quest: p.quest, id: String(found.entry.id), created: false }; }
    const id = changeSetId(ports, p.product, rel);
    const why = idProblem(ports, p.quest, id);
    if (why) { return refuse('idRefused', why); }
    const group = writeChangeSetGroup(ports, p, input.release.trim(), id, input.kind, input.line ?? `${rel.major}.x`);
    return isRefusal(group) ? group : { ok: true, quest: p.quest, id, created: true };
}

/**
 * A todo for a change item a replay set up in a new patch release (`tomAi_replay`, 08a_rcy6): filed in the product's
 * candidates file, a member of the release's change-set group (made when missing), its candidate flow `accepted`
 * (`category` and `replaces` in its data), `change_item` naming the item. The caller writes the item's `todo` in the
 * `PRM`.
 */
export function fileReplayedItem(
    ports: CandidatePorts,
    input: { release: string; item: string; title: string; category?: string; replaces?: string },
): { ok: true; quest: string; id: string; changeItem: string } | CandidateRefusal {
    const rel = parseRelease(input.release);
    if (!rel) { return refuse('invalidRelease', `"${input.release}" is no release.`); }
    const group = ensureChangeSetGroup(ports, { release: input.release, kind: 'patch' });
    if (isRefusal(group)) { return group; }
    const id = `rpl_${ports.dateCode()}-${rel.major}-${rel.minor}-${rel.patch}-${slug(input.item)}`;
    const why = idProblem(ports, group.quest, id);
    if (why) { return refuse('idRefused', why); }
    const changeItem = `${input.release}#${input.item}`;
    const variables: Record<string, string> = { ...(input.category ? { category: input.category } : {}), ...(input.replaces ? { replaces: input.replaces } : {}) };
    ports.create(group.quest, candidatesFileName(group.quest), {
        id, title: input.title || input.item, status: 'not-started', product: rel.product, change_item: changeItem,
        description: `The replay of ${input.replaces ?? 'a change item'} in the patch release ${input.release}, as its change item ${input.item}: carry the change over, then specify, realise and deliver it here.`,
        processes: [flowEntry(CANDIDATE_FLOW, rel.product, 'accepted', 'tool', ports.now(), variables)],
    });
    appendMember(ports, group.quest, group.id, id);
    return { ok: true, quest: group.quest, id, changeItem };
}

/** Write `patch` into the candidate flow's `variables` of the record (an `undefined` value removes the key). */
export function setCandidateVariables(ports: CandidatePorts, record: LocatedTodo, product: string, patch: Record<string, string | undefined>): void {
    const entries = record.entry.processes as TodoProcessEntry[] | undefined;
    const e = entryOf(entries, CANDIDATE_FLOW, product);
    if (!e) { return; }
    const variables: Record<string, string> = { ...(e.variables ?? {}) };
    for (const [k, v] of Object.entries(patch)) { if (v === undefined) { delete variables[k]; } else { variables[k] = v; } }
    if (JSON.stringify(variables) === JSON.stringify(e.variables ?? {})) { return; }
    const next: TodoProcessEntry = { ...e };
    if (Object.keys(variables).length) { next.variables = variables; } else { delete next.variables; }
    ports.update(record.quest, String(record.entry.id), { processes: withEntry(entries, next) });
}

/**
 * Abandon a planned release: its members go to the change set of `to` (a planned release of the same product) or back
 * to the candidates (their stage group, else the candidates group); the change-set group is cancelled and leaves the
 * candidates group and is deleted (recoverably, into the `-deleted` sibling); its planned `PRM` is removed. A release
 * whose run started (a release todo) is refused.
 */
export function abandonPlannedRelease(ports: CandidatePorts, input: { release: string; to?: string; releaseStarted?: boolean }): { ok: true; release: string; moved: string[]; to: string } | CandidateRefusal {
    const ctx = releaseContext(ports, input.release);
    if (isRefusal(ctx)) { return ctx; }
    if (input.releaseStarted) { return refuse('releaseStarted', `${ctx.release} has started (it has a release todo): it is withdrawn, not abandoned.`); }
    let target: ReleaseContext | undefined;
    if (input.to) {
        const t = releaseContext(ports, input.to);
        if (isRefusal(t)) { return t; }
        if (t.product !== ctx.product) { return refuse('otherProduct', `${input.to} is a release of ${t.product}, not of ${ctx.product}.`); }
        if (t.release === ctx.release) { return refuse('sameChangeSet', 'A release is not abandoned into itself.'); }
        target = t;
    }
    const moved: string[] = [];
    for (const member of list(ctx.changeSet.entry.comprised_of)) {
        const [q, id] = qualifyMember(member, ctx.quest);
        const result = target
            ? moveBetweenChangeSets(ports, { release: ctx.release, to: target.release, todo: `${q}/${id}` })
            : moveBackToCandidates(ports, { release: ctx.release, todo: `${q}/${id}` });
        if (!result.ok) { return refuse(result.code, `${result.error} (${moved.length} member(s) moved before it).`); }
        moved.push(`${q}/${id}`);
    }
    const candidates = ports.resolver().find(ctx.quest, String(ctx.candidates.entry.id))!;
    ports.update(ctx.quest, String(ctx.candidates.entry.id), withoutMember(candidates.entry, String(ctx.changeSet.entry.id)));
    ports.remove(ctx.quest, String(ctx.changeSet.entry.id));
    ports.planned?.removePrm({ quest: ctx.quest, product: ctx.product, version: ctx.version });
    return { ok: true, release: ctx.release, moved, to: target ? target.release : `${ctx.quest}/${String(ctx.candidates.entry.id)}` };
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export interface CandidateRow {
    member: string;
    record?: string;
    holder: string;
    holderKind: 'candidates' | 'stage' | 'deferred' | 'change_set' | 'group';
    release?: string;
    title?: string;
    status?: string;
    /** The record's `created`, `due` and `issue` (an accepted issue's record has one). */
    created?: string;
    due?: string;
    issue?: boolean;
    flow?: string;
    variables?: Record<string, string>;
    /** `refMissing`, `refDeleted`, `refArchived`, … */
    problems?: string[];
}

/** The product's candidates as rows (a dangling member and a deleted or archived record shown with its problem). */
export function listCandidates(ports: CandidatePorts, productRef: string): { ok: true; quest: string; product: string; group?: string; rows: CandidateRow[] } | CandidateRefusal {
    const p = resolveCandidateProduct(ports, productRef);
    if (isRefusal(p)) { return p; }
    const r = ports.resolver();
    const group = findCandidatesGroup(r, p.quest, p.product);
    const rows = candidateMemberships(r, ports.quests()).filter((m) => m.product === p.product && ref(m.candidates) === (group ? ref(group) : '')).map((m): CandidateRow => {
        const e = m.record?.entry;
        const flow = e ? entryOf(e.processes as TodoProcessEntry[] | undefined, CANDIDATE_FLOW, p.product) : undefined;
        const h = m.holder.entry;
        const holderKind = h.group_kind === 'candidates' ? 'candidates' : h.group_kind === 'change_set' ? 'change_set'
            : isDeferredGroupSource(h.source) ? 'deferred' : String(h.source ?? '').startsWith('tomspecs:') ? 'stage' : 'group';
        return {
            member: m.entryRef, holder: ref(m.holder), holderKind,
            ...(holderKind === 'change_set' ? { release: String(h.release) } : {}),
            ...(m.record ? { record: ref(m.record) } : {}),
            ...(e?.title ? { title: String(e.title) } : {}),
            ...(e?.status ? { status: String(e.status) } : {}),
            ...(e?.created ? { created: String(e.created) } : {}),
            ...(e?.due ? { due: String(e.due) } : {}),
            ...(e?.issue ? { issue: true } : {}),
            ...(flow?.status ? { flow: flow.status } : {}),
            ...(flow?.variables ? { variables: flow.variables } : {}),
            ...(m.problems.length ? { problems: m.problems } : {}),
        };
    });
    return { ok: true, quest: p.quest, product: p.product, ...(group ? { group: String(group.entry.id) } : {}), rows };
}
