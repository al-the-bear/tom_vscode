/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Release planning (release_cycles 08a_rcy2, part *part-planning*): proposing candidates, deciding requests, listing
 * what a release can take, and planning its change set — what the four planning tools (tools/release-planning-tools.ts)
 * and RELEASE PLANNING and INCOMING REQUESTS call. Todos are written through the candidates write path
 * (services/releaseCandidates.ts); a release's `PRM` through `tomspecs :spec-change-set` ({@link PlanningPorts.changeSet}).
 *
 * - **{@link proposeChangeItem}:** an own todo, another quest's todo (a pointer), or a request as text.
 * - **{@link decideCandidate}:** accept (agents too), refuse (only the user: an agent's is `userOnly`), or an agent's
 *   recommendation to refuse (written to the notes and to the flow's data, `recommendation: refuse`).
 * - **{@link planReleaseCandidates}:** the candidates, each with whether the release can take it now and why not.
 * - **{@link planChangeSet}:** add, remove, move and confirm, all or nothing. Three kinds of release:
 *   - **in work** (a `PRM` whose status is not `planned`): the `PRM` item and the todo's `change_item` in one
 *     operation — the command as a dry run (it names the new items), the todo side, the command's write; a failing
 *     write restores the todo side;
 *   - **planned** (its `PRM` `planned`, TD-64): the todo moves into the change-set group; {@link materialiseChangeSet}
 *     writes the items when the release starts;
 *   - **a product without a specification:** the change-set group and `change_item` with `CHI-ITEM-<n>` counted from
 *     the release's todos; no `PRM`.
 * - **Who takes:** a change set is finalised by a person. An agent's `add` never takes: in a release in work it writes
 *   the item `proposed`, otherwise it records `proposedFor` in the candidate flow's data. `confirm` asks you
 *   ({@link PlanningPorts.askConfirm}, no timeout) and takes what you confirm. Removing or moving an item from
 *   `specified` on is a drop or a move you decide: the agent's call asks you first.
 *
 * vscode-free: everything goes through {@link PlanningPorts}. Tested in `tools/__tests__/release-planning-tools.test.ts`.
 */

import {
    addOwnTodo, addRequestPointer, addRequestText, candidateMemberships, changeSetPlan, CANDIDATE_FLOW, ensureChangeSetGroup, findChangeSetGroup,
    listCandidates, membershipOf, moveBackToCandidates, moveBetweenChangeSets, moveToChangeSet, parseRelease, resolveCandidateProduct,
    setCandidateFlow, setCandidateVariables, type AddCandidateResult, type CandidateMembership, type CandidatePorts, type CandidateRefusal,
    type CandidateRow, type NeededBy,
} from './releaseCandidates';
import { entryOf } from '../utils/processItem';
import { qualifyMember, type LocatedTodo } from '../utils/todoResolver';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';

// ---------------------------------------------------------------------------
// The release model's tables
// ---------------------------------------------------------------------------

/** The category letters and the model's names. */
export const CATEGORY_NAMES: Readonly<Record<string, string>> = { A: 'aRequest', B: 'bInternal', C: 'cFeature', D: 'dFix', E: 'eCoreIdea', F: 'fDefect' };

/**
 * Which categories each release kind takes (`tom_specs_release_cycles.md` §RCY-MOD-KND, the runtime's
 * `K_RELEASE_CATEGORY_TABLE`): the condition — `yes`, `urgent` / `fixSized` (taken, confirmed in the planning review),
 * `notBlocked` (a C feature that nothing blocks).
 */
export const RELEASE_CATEGORY_TABLE: Readonly<Record<string, Readonly<Record<string, string>>>> = {
    initial: {},
    emergency: { D: 'urgent', F: 'urgent' },
    patch: { A: 'fixSized', D: 'yes', F: 'yes' },
    minor: { A: 'yes', B: 'yes', C: 'notBlocked', D: 'yes', F: 'yes' },
    major: { A: 'yes', B: 'yes', C: 'yes', D: 'yes', E: 'yes', F: 'yes' },
};

/** The item statuses an item is removed in; from `specified` on it is dropped or moved. */
const REMOVABLE = new Set(['proposed', 'taken']);
const CHANGED = new Set(['specified', 'realized', 'delivered']);
const DONE = new Set(['completed', 'cancelled']);
const LINK_PREFIX = /^(FPE|FRE|TERQ|SECRQ|ORRQ|STAGE)-/;

// ---------------------------------------------------------------------------
// Ports
// ---------------------------------------------------------------------------

/** One change item of a `PRM`. */
export interface PrmItem {
    id: string;
    todo?: string;
    status?: string;
    category?: string;
}

/** What a release's `PRM` says. */
export interface PrmState {
    kind: string;
    status: string;
    line?: string;
    items: PrmItem[];
}

/** One operation of `tomspecs :spec-change-set`. */
export interface ChangeSetOp {
    op: 'add' | 'take' | 'remove' | 'drop' | 'move';
    todo?: string;
    category?: string;
    title?: string;
    source?: string;
    links?: string[];
    status?: 'proposed' | 'taken';
    item?: string;
    reason?: string;
    to?: string;
}

/** What `:spec-change-set` answered. */
export type ChangeSetRun =
    | { ok: true; applied: boolean; revision?: string; ops: Array<{ index: number; op: string; item: string | null; status: string | null; confirm: string[]; refused: { code: string; message: string } | null }> }
    | { ok: false; code: string; error: string };

export interface PlanningPorts {
    candidates: CandidatePorts;
    /** Whether the product has a specification (a product folder with release folders). */
    hasSpecification(quest: string, product: string): boolean;
    /** The release's `PRM`, when its folder has one. */
    readPrm(quest: string, product: string, version: string): PrmState | undefined;
    /** Run `:spec-change-set` on the release's `PRM` (`dryRun`: answer, write nothing; `expectedRevision`: refused when it moved). */
    changeSet(quest: string, product: string, version: string, ops: ChangeSetOp[], opts: { dryRun: boolean; expectedRevision?: string }): Promise<ChangeSetRun>;
    /** Ask the user which of `items` to confirm (`tomAi_askUser`, no timeout); answers the confirmed ids. */
    askConfirm(question: string, items: Array<{ id: string; label: string }>): Promise<string[]>;
}

/** Who calls: an agent (a tool call) or the user (a view); `planningStep`: the planning run or a release run's planning step. */
export interface PlanningCaller {
    actor: 'agent' | 'user';
    /** The caller's quest (the requester of a request as text). */
    quest: string;
    planningStep?: boolean;
}

export type PlanningRefusal = CandidateRefusal & Record<string, unknown>;
const refuse = (code: string, error: string, extra: Record<string, unknown> = {}): PlanningRefusal => ({ ok: false, code, error, ...extra });
const isRefusal = (x: unknown): x is CandidateRefusal => !!x && typeof x === 'object' && (x as PlanningRefusal).ok === false;
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const ref = (t: LocatedTodo): string => `${t.quest}/${String(t.entry.id)}`;

// ---------------------------------------------------------------------------
// tomAi_proposeChangeItem
// ---------------------------------------------------------------------------

export interface ProposeInput {
    product: string;
    /** An existing todo: `<quest>/<id>`, or an id of the caller's quest. */
    todo?: string;
    title?: string;
    text?: string;
    category?: string;
    rootCause?: string;
    reason?: string;
    neededBy?: NeededBy;
    body?: unknown;
    body_type?: string;
}

/** A candidate added as the write path's member table says (see the module comment). */
export function proposeChangeItem(ports: PlanningPorts, input: ProposeInput, caller: PlanningCaller): AddCandidateResult {
    const c = ports.candidates;
    const data = { category: input.category, rootCause: input.rootCause, reason: input.reason, neededBy: input.neededBy };
    const by = caller.actor;
    if (str(input.todo)) {
        const p = resolveCandidateProduct(c, input.product);
        if (isRefusal(p)) { return p; }
        const [q, id] = qualifyMember(input.todo!.trim(), caller.quest);
        if (q === p.quest) { return addOwnTodo(c, { product: input.product, todo: id, ...data, by }); }
        return addRequestPointer(c, { product: input.product, todo: `${q}/${id}`, ...data, requester: { quest: q, ...(input.neededBy?.release ? { release: input.neededBy.release } : {}) }, by });
    }
    if (input.text === undefined && input.title === undefined) { return refuse('missingTodo', 'Name a todo (`todo`), or give the request a `title` and `text`.'); }
    return addRequestText(c, {
        product: input.product, title: input.title ?? '', text: input.text ?? '', ...data, by,
        requester: { quest: caller.quest, ...(input.neededBy?.release ? { release: input.neededBy.release } : {}) },
        ...(input.body !== undefined ? { body: input.body, body_type: input.body_type } : {}),
    });
}

// ---------------------------------------------------------------------------
// tomAi_decideCandidate
// ---------------------------------------------------------------------------

export interface DecideInput {
    product: string;
    candidate: string;
    decision: 'accept' | 'refuse' | 'recommendRefuse';
    reason?: string;
}

export type DecideResult = { ok: true; record: string; decision: string; flow: string; coreStatus?: string } | PlanningRefusal;

/** Accept or refuse a proposed candidate, or record an agent's recommendation to refuse (see the module comment). */
export function decideCandidate(ports: PlanningPorts, input: DecideInput, caller: PlanningCaller): DecideResult {
    const c = ports.candidates;
    const p = resolveCandidateProduct(c, input.product);
    if (isRefusal(p)) { return p; }
    const r = c.resolver();
    const [q, id] = qualifyMember(input.candidate ?? '', p.quest);
    const held = membershipOf(candidateMemberships(r, c.quests()), r, q, id);
    if (!held || held.product !== p.product || !held.record) { return refuse('notACandidate', `${q}/${id} is no candidate of ${p.product}.`); }
    const flow = entryOf(held.record.entry.processes as TodoProcessEntry[] | undefined, CANDIDATE_FLOW, p.product)?.status;
    if (flow !== 'proposed') { return refuse('notProposed', `${ref(held.record)} is ${flow ?? 'without a candidate flow'}: only a proposed candidate is decided.`); }
    switch (input.decision) {
        case 'accept': {
            const moved = setCandidateFlow(c, { product: p.product, todo: `${held.record.quest}/${String(held.record.entry.id)}`, status: 'accepted', by: caller.actor, ...(str(input.reason) ? { note: input.reason } : {}) });
            return moved.ok ? { ok: true, record: moved.record, decision: 'accept', flow: 'accepted', ...(moved.coreStatus ? { coreStatus: moved.coreStatus } : {}) } : moved;
        }
        case 'refuse': {
            if (caller.actor !== 'user') {
                return refuse('userOnly', 'A refusal is always the user\'s: record a recommendation instead (`decision: recommendRefuse`), which INCOMING REQUESTS shows.');
            }
            if (!str(input.reason)) { return refuse('missingReason', 'A refusal gives its reason (written to the notes).'); }
            const moved = setCandidateFlow(c, { product: p.product, todo: `${held.record.quest}/${String(held.record.entry.id)}`, status: 'refused', by: 'user', note: input.reason });
            return moved.ok ? { ok: true, record: moved.record, decision: 'refuse', flow: 'refused', ...(moved.coreStatus ? { coreStatus: moved.coreStatus } : {}) } : moved;
        }
        case 'recommendRefuse': {
            if (!str(input.reason)) { return refuse('missingReason', 'A recommendation gives its reason.'); }
            const record = held.record;
            setCandidateVariables(c, record, p.product, { recommendation: 'refuse', recommendationReason: input.reason!.trim() });
            const now = c.resolver().find(record.quest, String(record.entry.id))!;
            const line = `[${c.now()}] candidate (${p.product}): ${caller.actor === 'user' ? 'you' : 'an agent'} recommend${caller.actor === 'user' ? '' : 's'} refusing it: ${input.reason!.trim()}`;
            c.update(record.quest, String(record.entry.id), { notes: str(now.entry.notes) ? `${String(now.entry.notes).replace(/\s+$/, '')}\n${line}` : line });
            return { ok: true, record: ref(record), decision: 'recommendRefuse', flow: 'proposed' };
        }
        default:
            return refuse('invalidDecision', `"${String(input.decision)}" is no decision: accept, refuse, recommendRefuse.`);
    }
}

// ---------------------------------------------------------------------------
// The release a plan is about
// ---------------------------------------------------------------------------

/** How a release's change set is held: `inWork` (its PRM), `planned` (the change-set group), `noSpec` (group and counted ids). */
export type ReleaseMode = 'inWork' | 'planned' | 'noSpec';

export interface PlanningRelease {
    release: string;
    quest: string;
    product: string;
    version: string;
    kind: string;
    status: string;
    mode: ReleaseMode;
    prm?: PrmState;
    changeSet?: LocatedTodo;
}

/** The release `release` as planning sees it, or the refusal of one it cannot plan. */
export function planningRelease(ports: PlanningPorts, release: string): PlanningRelease | PlanningRefusal {
    const rel = parseRelease(release ?? '');
    if (!rel) { return refuse('invalidRelease', `"${release}" is no release: write <product>@<major>.<minor>.<patch>.`); }
    const p = resolveCandidateProduct(ports.candidates, rel.product);
    if (isRefusal(p)) { return p; }
    const name = `${p.product}@${rel.version}`;
    const changeSet = findChangeSetGroup(ports.candidates.resolver(), p.quest, name);
    const spec = ports.hasSpecification(p.quest, p.product);
    const prm = spec ? ports.readPrm(p.quest, p.product, rel.version) : undefined;
    const plan = changeSet ? changeSetPlan(changeSet.entry) : undefined;
    if (!prm && !plan) { return refuse('unknownRelease', `${name} is neither a release with a PRM nor a planned release (createPlannedRelease, RELEASE PLANNING's New planned release).`); }
    const kind = prm?.kind ?? plan!.kind;
    const status = prm?.status ?? 'planned';
    if (status === 'released' || status === 'withdrawn') { return refuse('releaseClosed', `${name} is ${status}: its change set is the record.`); }
    if (kind === 'initial') { return refuse('initialDevelopment', `${name} is the initial development: it has no change set (its scope is the whole specification).`); }
    const mode: ReleaseMode = !spec || !prm ? 'noSpec' : status === 'planned' ? 'planned' : 'inWork';
    return { release: name, quest: p.quest, product: p.product, version: rel.version, kind, status, mode, ...(prm ? { prm } : {}), ...(changeSet ? { changeSet } : {}) };
}

/** Whether `kind` takes `category`, and on which condition. */
export function kindCondition(kind: string, category: string): string | undefined {
    return RELEASE_CATEGORY_TABLE[kind]?.[category];
}

/** What a release taking the candidate needs confirmed in the planning review (an A item of a patch, every item of an emergency). */
function confirmFlags(kind: string, category: string): string[] {
    const condition = kindCondition(kind, category);
    return condition === 'urgent' ? ['urgent'] : condition === 'fixSized' ? ['fixSized'] : [];
}

/** The change item ids a record carries for `release`. */
const changeItemOf = (e: Record<string, unknown>): string | undefined => str(e.change_item);

// ---------------------------------------------------------------------------
// tomAi_planReleaseCandidates
// ---------------------------------------------------------------------------

export interface CandidateAssessment extends CandidateRow {
    category?: string;
    /** With a release: whether it can take it now, else why not. */
    canTake?: boolean;
    why?: string[];
    blockedBy?: string[];
    confirm?: string[];
    proposedFor?: string;
}

/** The candidates of a product, each with whether `release` can take it now (see the module comment). */
export function planReleaseCandidates(ports: PlanningPorts, input: { product: string; release?: string }): { ok: true; product: string; quest: string; release?: string; kind?: string; candidates: CandidateAssessment[]; flagged: string[] } | PlanningRefusal {
    const listed = listCandidates(ports.candidates, input.product);
    if (isRefusal(listed)) { return listed; }
    let target: PlanningRelease | undefined;
    if (str(input.release)) {
        const t = planningRelease(ports, input.release!);
        if (isRefusal(t)) { return t; }
        if (t.product !== listed.product) { return refuse('otherProduct', `${t.release} is a release of ${t.product}, not of ${listed.product}.`); }
        target = t;
    }
    const r = ports.candidates.resolver();
    const flagged: string[] = [];
    const candidates = listed.rows.map((row): CandidateAssessment => {
        const record = row.record ? r.resolve(...splitRef(row.record)).record : undefined;
        const category = row.variables?.category;
        const blockedBy = record ? list(record.entry.blocked_by) : [];
        const out: CandidateAssessment = { ...row, ...(category ? { category } : {}), ...(blockedBy.length ? { blockedBy } : {}), ...(row.variables?.proposedFor ? { proposedFor: row.variables.proposedFor } : {}) };
        if (!target || !record || (row.holderKind !== 'candidates' && row.holderKind !== 'stage' && row.holderKind !== 'deferred' && row.holderKind !== 'change_set')) { return out; }
        if (record.entry.status === 'group' || list(record.entry.comprised_of).length) { return out; }
        const why = takeRefusals(target, record, row, category, blockedBy).map((x) => x.error);
        const confirm = category ? confirmFlags(target.kind, category) : [];
        if (!why.length && confirm.length) { flagged.push(row.member); }
        return { ...out, canTake: !why.length, ...(why.length ? { why } : {}), ...(confirm.length ? { confirm } : {}) };
    });
    return { ok: true, product: listed.product, quest: listed.quest, ...(target ? { release: target.release, kind: target.kind } : {}), candidates, flagged };
}

const splitRef = (x: string): [string, string] => [x.slice(0, x.indexOf('/')), x.slice(x.indexOf('/') + 1)];

/** Why `target` cannot take the candidate now (codes and words); empty when it can. */
function takeRefusals(target: PlanningRelease, record: LocatedTodo, row: { holderKind: string; release?: string; flow?: string }, category: string | undefined, blockedBy: string[]): Array<{ code: string; error: string }> {
    const out: Array<{ code: string; error: string }> = [];
    const id = ref(record);
    if (row.holderKind === 'change_set') {
        out.push(row.release === target.release
            ? { code: 'inChangeSet', error: `${id} is in the change set of ${target.release} already` }
            : { code: 'inOtherRelease', error: `${id} is in the change set of ${row.release}` });
    } else if (changeItemOf(record.entry)) {
        out.push({ code: 'inOtherRelease', error: `${id} is the change item ${changeItemOf(record.entry)}` });
    }
    if (row.flow !== 'accepted') { out.push({ code: 'notAccepted', error: `${id} is ${row.flow ?? 'without a candidate flow'}, not accepted` }); }
    const cat = category ?? 'B';
    const condition = kindCondition(target.kind, cat);
    if (!condition) { out.push({ code: 'kindRefusesCategory', error: `a ${target.kind} release takes no category ${cat} item` }); }
    if (cat === 'C' && blockedBy.length) { out.push({ code: 'featureBlocked', error: `${id} is blocked by ${blockedBy.join(', ')}` }); }
    if (DONE.has(String(record.entry.status ?? ''))) { out.push({ code: 'finished', error: `${id} is ${String(record.entry.status)}` }); }
    return out;
}

// ---------------------------------------------------------------------------
// tomAi_planChangeSet
// ---------------------------------------------------------------------------

export interface PlanChangeSetInput {
    release: string;
    add?: Array<{ todo: string; category?: string }>;
    remove?: Array<{ todo: string; reason?: string }>;
    move?: Array<{ todo: string; to: string; reason?: string }>;
    confirm?: string[];
}

/** One item's answer. */
export interface PlannedItem {
    todo: string;
    action: 'add' | 'remove' | 'move' | 'confirm';
    /** `taken`, `proposed` (an agent's add, or a proposal recorded), `removed`, `dropped`, `moved`, `declined`. */
    status?: string;
    item?: string;
    changeItem?: string;
    confirm?: string[];
    to?: string;
    refused?: string;
    error?: string;
}

export type PlanChangeSetResult = { ok: true; release: string; mode: ReleaseMode; items: PlannedItem[] } | (PlanningRefusal & { items?: PlannedItem[] });

/** A take to be made: the record, its membership, category, PRM fields. */
interface Take {
    todo: string;
    held: CandidateMembership;
    record: LocatedTodo;
    category: string;
    status: 'taken' | 'proposed';
    /** An agent's take of a planned release / a product without a specification: only `proposedFor` is recorded. */
    proposalOnly: boolean;
    confirm: string[];
    opIndex?: number;
}

/**
 * The PRM fields of a candidate: its source (request, issue, feature, team) and its links — the Blueprint features,
 * requirements and stages its own `source`, its stage group's and the group it came from name (`tomspecs:<bp>#<id>`).
 */
function prmFields(ports: PlanningPorts, held: CandidateMembership, record: LocatedTodo, category: string): { source: string; links: string[] } {
    const vars = entryOf(record.entry.processes as TodoProcessEntry[] | undefined, CANDIDATE_FLOW, held.product)?.variables ?? {};
    const from = vars.fromGroup ? ports.candidates.resolver().find(held.holder.quest, vars.fromGroup)?.entry.source : undefined;
    const sources = [record.entry.source, held.holder.entry.source, from].map((x) => String(x ?? '')).filter((x) => x.startsWith('tomspecs:'));
    const links = sources.map((x) => x.slice(x.lastIndexOf('#') + 1)).filter((x) => LINK_PREFIX.test(x));
    const source = vars.requesterQuest ? 'request' : record.entry.issue ? 'issue' : category === 'C' || sources.length ? 'feature' : 'team';
    return { source, links: [...new Set(links)] };
}

/** A todo named in an input, as `<quest>/<id>` (a bare id is in the product's quest). */
function heldOf(ports: PlanningPorts, target: PlanningRelease, todo: string): CandidateMembership | PlanningRefusal {
    const r = ports.candidates.resolver();
    const [q, id] = qualifyMember(todo ?? '', target.quest);
    const held = membershipOf(candidateMemberships(r, ports.candidates.quests()), r, q, id);
    if (!held) { return refuse('notACandidate', `${q}/${id} is no candidate.`); }
    if (held.product !== target.product) { return refuse('otherProduct', `${q}/${id} is a candidate of ${held.product}, not of ${target.product}.`); }
    if (!held.record || held.problems.includes('refDeleted')) { return refuse(held.problems[0] ?? 'refMissing', `The record of ${held.entryRef} does not resolve.`); }
    return held;
}

/** The members a take of a stage or deferred group stands for: its open todos, each as a C feature. */
function expandAdd(ports: PlanningPorts, target: PlanningRelease, add: { todo: string; category?: string }): Array<{ todo: string; category?: string }> {
    const held = heldOf(ports, target, add.todo);
    if (isRefusal(held) || !held.record) { return [add]; }
    const e = held.record.entry;
    if (!(e.status === 'group' || list(e.comprised_of).length) || !String(e.source ?? '').startsWith('tomspecs:')) { return [add]; }
    const r = ports.candidates.resolver();
    return list(e.comprised_of).map((m) => qualifyMember(m, held.record!.quest)).filter(([q, id]) => {
        const rec = r.resolve(q, id).record;
        return !!rec && !DONE.has(String(rec.entry.status ?? ''));
    }).map(([q, id]) => ({ todo: `${q}/${id}`, category: add.category ?? 'C' }));
}

/** The next counted change item of a release without a `PRM`. */
function nextCountedItem(ports: PlanningPorts, release: string, taken: Set<number>): string {
    const r = ports.candidates.resolver();
    let max = 0;
    for (const q of ports.candidates.quests()) {
        for (const t of r.liveEntries(q)) {
            const m = new RegExp(`^${release.replace(/[.@]/g, (c) => `\\${c}`)}#CHI-ITEM-(\\d+)$`).exec(String(t.entry.change_item ?? ''));
            if (m) { max = Math.max(max, Number(m[1])); }
        }
    }
    for (const n of taken) { max = Math.max(max, n); }
    taken.add(max + 1);
    return `CHI-ITEM-${max + 1}`;
}

/** The fields of the records and groups a plan touches, to restore them when the `PRM` write fails. */
function snapshot(ports: PlanningPorts, refs: Iterable<string>): Map<string, Record<string, unknown>> {
    const r = ports.candidates.resolver();
    const out = new Map<string, Record<string, unknown>>();
    for (const x of refs) {
        const [q, id] = splitRef(x);
        const t = r.find(q, id);
        if (!t) { continue; }
        out.set(x, Object.fromEntries(['comprised_of', 'phases', 'processes', 'change_item', 'notes', 'status'].map((k) => [k, t.entry[k] === undefined ? null : structuredClone(t.entry[k])])));
    }
    return out;
}

function restore(ports: PlanningPorts, saved: Map<string, Record<string, unknown>>): void {
    for (const [x, fields] of saved) {
        const [q, id] = splitRef(x);
        ports.candidates.update(q, id, fields);
    }
}

/**
 * Plan the change set of `input.release`: add, remove, move, confirm — checked together, all or nothing (see the
 * module comment).
 */
export async function planChangeSet(ports: PlanningPorts, input: PlanChangeSetInput, caller: PlanningCaller): Promise<PlanChangeSetResult> {
    const target = planningRelease(ports, input.release);
    if (isRefusal(target)) { return target; }
    const c = ports.candidates;
    if (!(input.add?.length || input.remove?.length || input.move?.length || input.confirm?.length)) { return refuse('noChanges', 'Give at least one of add, remove, move, confirm.'); }
    const byUser = caller.actor === 'user';
    const items: PlannedItem[] = [];
    const ops: ChangeSetOp[] = [];
    const takes: Take[] = [];
    const removals: Array<{ held: CandidateMembership; record: LocatedTodo; prmItem?: PrmItem; drop: boolean; reason?: string; opIndex?: number; answer: PlannedItem }> = [];
    const moves: Array<{ held: CandidateMembership; record: LocatedTodo; to: PlanningRelease; prmItem?: PrmItem; reason?: string; opIndex?: number; answer: PlannedItem }> = [];
    const confirms: Array<{ held: CandidateMembership; record: LocatedTodo; prmItem?: PrmItem; answer: PlannedItem }> = [];
    const refused = (todo: string, action: PlannedItem['action'], code: string, error: string): void => { items.push({ todo, action, refused: code, error }); };

    // --- Adds -----------------------------------------------------------------------------------------------
    for (const add of (input.add ?? []).flatMap((a) => expandAdd(ports, target, a))) {
        const held = heldOf(ports, target, add.todo);
        if (isRefusal(held)) { refused(add.todo, 'add', held.code, held.error); continue; }
        const record = held.record!;
        const vars = entryOf(record.entry.processes as TodoProcessEntry[] | undefined, CANDIDATE_FLOW, held.product)?.variables ?? {};
        const category = (str(add.category) ?? vars.category ?? 'B').toUpperCase();
        if (!CATEGORY_NAMES[category]) { refused(held.entryRef, 'add', 'invalidCategory', `"${category}" is no category (A to F).`); continue; }
        if (record.entry.status === 'group' || list(record.entry.comprised_of).length) { refused(held.entryRef, 'add', 'notACandidate', `${held.entryRef} is a group: take a stage group's features (add the stage group) or the todos one by one.`); continue; }
        const flow = entryOf(record.entry.processes as TodoProcessEntry[] | undefined, CANDIDATE_FLOW, held.product)?.status;
        const why = takeRefusals(target, record, { holderKind: held.holder.entry.group_kind === 'change_set' ? 'change_set' : 'candidates', release: String(held.holder.entry.release ?? ''), flow }, category, list(record.entry.blocked_by));
        if (why.length) { refused(held.entryRef, 'add', why[0].code, why.map((w) => w.error).join('; ')); continue; }
        const proposalOnly = !byUser && target.mode !== 'inWork';
        const take: Take = { todo: held.entryRef, held, record, category, status: byUser ? 'taken' : 'proposed', proposalOnly, confirm: confirmFlags(target.kind, category) };
        if (target.mode === 'inWork') {
            const f = prmFields(ports, held, record, category);
            take.opIndex = ops.push({ op: 'add', todo: ref(record), category, title: String(record.entry.title ?? record.entry.id), source: f.source, links: f.links, status: take.status }) - 1;
        }
        takes.push(take);
    }

    // --- Removes ----------------------------------------------------------------------------------------------
    for (const rm of input.remove ?? []) {
        const held = heldOf(ports, target, rm.todo);
        if (isRefusal(held)) { refused(rm.todo, 'remove', held.code, held.error); continue; }
        const record = held.record!;
        const answer: PlannedItem = { todo: held.entryRef, action: 'remove' };
        const vars = entryOf(record.entry.processes as TodoProcessEntry[] | undefined, CANDIDATE_FLOW, held.product)?.variables ?? {};
        const inSet = held.holder.entry.group_kind === 'change_set' && held.holder.entry.release === target.release;
        if (!inSet) {
            if (vars.proposedFor === target.release) { removals.push({ held, record, drop: false, answer: { ...answer, status: 'proposalWithdrawn' } }); continue; }
            refused(held.entryRef, 'remove', 'notInChangeSet', `${held.entryRef} is not in the change set of ${target.release}.`);
            continue;
        }
        const itemId = changeItemOf(record.entry)?.startsWith(`${target.release}#`) ? changeItemOf(record.entry)!.split('#')[1] : undefined;
        const prmItem = target.mode === 'inWork' && itemId ? target.prm!.items.find((i) => i.id === itemId) : undefined;
        if (prmItem && CHANGED.has(prmItem.status ?? '')) {
            if (!str(rm.reason)) { refused(held.entryRef, 'remove', 'missingReason', `${prmItem.id} is ${prmItem.status}: dropping it needs its reason.`); continue; }
            removals.push({ held, record, prmItem, drop: true, reason: rm.reason, answer: { ...answer, item: prmItem.id } });
            continue;
        }
        if (prmItem && !REMOVABLE.has(prmItem.status ?? '')) { refused(held.entryRef, 'remove', 'wrongStatus', `${prmItem.id} is ${prmItem.status}: it is no longer in the change set.`); continue; }
        removals.push({ held, record, prmItem, drop: false, answer: { ...answer, ...(prmItem ? { item: prmItem.id } : {}) } });
    }

    // --- Moves ----------------------------------------------------------------------------------------------
    for (const mv of input.move ?? []) {
        const held = heldOf(ports, target, mv.todo);
        if (isRefusal(held)) { refused(mv.todo, 'move', held.code, held.error); continue; }
        const to = planningRelease(ports, mv.to);
        if (isRefusal(to)) { refused(held.entryRef, 'move', to.code, to.error); continue; }
        if (to.product !== target.product) { refused(held.entryRef, 'move', 'otherProduct', `${to.release} is a release of ${to.product}.`); continue; }
        if (to.release === target.release) { refused(held.entryRef, 'move', 'sameChangeSet', `${held.entryRef} is in ${target.release} already.`); continue; }
        if (to.mode === 'inWork') { refused(held.entryRef, 'move', 'targetInWork', `${to.release} is in work: move to a planned release; a release in work takes it with add.`); continue; }
        const record = held.record!;
        if (!(held.holder.entry.group_kind === 'change_set' && held.holder.entry.release === target.release)) {
            refused(held.entryRef, 'move', 'notInChangeSet', `${held.entryRef} is not in the change set of ${target.release}.`); continue;
        }
        const itemId = changeItemOf(record.entry)?.startsWith(`${target.release}#`) ? changeItemOf(record.entry)!.split('#')[1] : undefined;
        const prmItem = target.mode === 'inWork' && itemId ? target.prm!.items.find((i) => i.id === itemId) : undefined;
        if (prmItem && CHANGED.has(prmItem.status ?? '') && !str(mv.reason)) { refused(held.entryRef, 'move', 'missingReason', `${prmItem.id} is ${prmItem.status}: moving it needs its reason.`); continue; }
        moves.push({ held, record, to, prmItem, ...(str(mv.reason) ? { reason: mv.reason } : {}), answer: { todo: held.entryRef, action: 'move', to: to.release, ...(prmItem ? { item: prmItem.id } : {}) } });
    }

    // --- Confirms ---------------------------------------------------------------------------------------------
    for (const todo of input.confirm ?? []) {
        const held = heldOf(ports, target, todo);
        if (isRefusal(held)) { refused(todo, 'confirm', held.code, held.error); continue; }
        const record = held.record!;
        const vars = entryOf(record.entry.processes as TodoProcessEntry[] | undefined, CANDIDATE_FLOW, held.product)?.variables ?? {};
        const itemId = changeItemOf(record.entry)?.startsWith(`${target.release}#`) ? changeItemOf(record.entry)!.split('#')[1] : undefined;
        const prmItem = target.mode === 'inWork' && itemId ? target.prm!.items.find((i) => i.id === itemId) : undefined;
        if (prmItem?.status === 'proposed' || vars.proposedFor === target.release) {
            confirms.push({ held, record, ...(prmItem ? { prmItem } : {}), answer: { todo: held.entryRef, action: 'confirm', ...(prmItem ? { item: prmItem.id } : {}) } });
        } else {
            refused(held.entryRef, 'confirm', 'notProposed', `${held.entryRef} is no proposal for ${target.release}.`);
        }
    }
    if (items.some((i) => i.refused)) {
        return { ...refuse('refused', `Nothing was written: ${items.filter((i) => i.refused).length} item(s) refused.`), items };
    }

    // --- Your decisions: drops, moves of changed items, and confirmations -------------------------------------
    const changedDecisions = [...removals.filter((x) => x.drop), ...moves.filter((m) => m.prmItem && CHANGED.has(m.prmItem.status ?? ''))];
    if (changedDecisions.length && !byUser) {
        const ids = await ports.askConfirm(
            `These items of ${target.release} have specification written for them (from specified on). Dropping or moving them must be undone or carried in the documents: which do you decide?`,
            changedDecisions.map((d) => ({ id: d.held.entryRef, label: `${'drop' in d && d.drop ? 'Drop' : `Move to ${(d as { to: PlanningRelease }).to.release}`} ${d.held.entryRef} (${d.prmItem!.id}, ${d.prmItem!.status})` })),
        );
        for (const d of changedDecisions) {
            if (!ids.includes(d.held.entryRef)) {
                d.answer.status = 'needsUser';
                if ('drop' in d) { removals.splice(removals.indexOf(d), 1); } else { moves.splice(moves.indexOf(d), 1); }
                items.push(d.answer);
            }
        }
    }
    if (confirms.length && !byUser) {
        const ids = await ports.askConfirm(`Take these proposals into ${target.release}?`, confirms.map((x) => ({ id: x.held.entryRef, label: `${x.held.entryRef}${x.prmItem ? ` (${x.prmItem.id})` : ''}: ${String(x.record.entry.title ?? '')}` })));
        for (const x of [...confirms]) {
            if (!ids.includes(x.held.entryRef)) { confirms.splice(confirms.indexOf(x), 1); items.push({ ...x.answer, status: 'declined' }); }
        }
    }

    // --- The PRM operations of a release in work ----------------------------------------------------------------
    for (const rm of removals) {
        if (!rm.prmItem) { continue; }
        rm.opIndex = ops.push(rm.drop ? { op: 'drop', item: rm.prmItem.id, reason: rm.reason } : { op: 'remove', item: rm.prmItem.id }) - 1;
    }
    for (const mv of moves) {
        if (!mv.prmItem) { continue; }
        const changed = CHANGED.has(mv.prmItem.status ?? '');
        mv.opIndex = ops.push(changed ? { op: 'move', item: mv.prmItem.id, to: mv.to.version, reason: mv.reason } : { op: 'remove', item: mv.prmItem.id }) - 1;
    }
    const confirmOps = new Map<CandidateMembership, number>();
    for (const x of confirms) { if (x.prmItem) { confirmOps.set(x.held, ops.push({ op: 'take', item: x.prmItem.id }) - 1); } }

    let revision: string | undefined;
    const opResults = new Map<number, { item: string | null; status: string | null; confirm: string[] }>();
    if (ops.length) {
        const dry = await ports.changeSet(target.quest, target.product, target.version, ops, { dryRun: true });
        if (!dry.ok) { return refuse(dry.code, dry.error); }
        const bad = dry.ops.filter((o) => o.refused);
        if (bad.length) {
            for (const o of bad) {
                const owner = takes.find((t) => t.opIndex === o.index)?.todo ?? removals.find((x) => x.opIndex === o.index)?.held.entryRef ?? moves.find((x) => x.opIndex === o.index)?.held.entryRef ?? [...confirmOps].find(([, i]) => i === o.index)?.[0].entryRef ?? `op ${o.index}`;
                refused(owner, ops[o.index].op === 'add' ? 'add' : 'remove', o.refused!.code, o.refused!.message);
            }
            return { ...refuse('refused', `Nothing was written: the PRM refused ${bad.length} operation(s).`), items };
        }
        revision = dry.revision;
        for (const o of dry.ops) { opResults.set(o.index, { item: o.item, status: o.status, confirm: o.confirm }); }
    }

    // --- The todo side ------------------------------------------------------------------------------------------
    // A started release planned without a change-set group gets one (only now: a refused plan writes nothing).
    if (!target.changeSet) {
        const g = ensureChangeSetGroup(c, { release: target.release, kind: target.kind, ...(target.prm?.line ? { line: target.prm.line } : {}) });
        if (isRefusal(g)) { return g; }
        target.changeSet = c.resolver().find(target.quest, g.id);
    }
    const touched = new Set<string>([ref(target.changeSet!), ...[...takes, ...removals, ...moves, ...confirms].flatMap((x) => [ref(x.record), ref(x.held.holder), x.held.entryRef, ref(x.held.candidates)])]);
    for (const m of moves) { const g = findChangeSetGroup(c.resolver(), m.to.quest, m.to.release); if (g) { touched.add(ref(g)); } }
    const saved = snapshot(ports, touched);
    const counted = new Set<number>();
    try {
        for (const t of takes) {
            if (t.proposalOnly) {
                setCandidateVariables(c, c.resolver().find(t.record.quest, String(t.record.entry.id))!, t.held.product, { proposedFor: target.release });
                items.push({ todo: t.todo, action: 'add', status: 'proposed', ...(t.confirm.length ? { confirm: t.confirm } : {}) });
                continue;
            }
            const moved = moveToChangeSet(c, { release: target.release, todo: t.todo });
            if (!moved.ok) { throw Object.assign(new Error(moved.error), { code: moved.code }); }
            const itemId = t.opIndex !== undefined ? opResults.get(t.opIndex)?.item ?? undefined : target.mode === 'noSpec' ? nextCountedItem(ports, target.release, counted) : undefined;
            const changeItem = itemId ? `${target.release}#${itemId}` : undefined;
            const fresh = c.resolver().find(t.record.quest, String(t.record.entry.id))!;
            if (changeItem) { c.update(t.record.quest, String(t.record.entry.id), { change_item: changeItem }); }
            setCandidateVariables(c, c.resolver().find(fresh.quest, String(fresh.entry.id))!, t.held.product, { proposedFor: undefined, category: t.category });
            const confirm = t.opIndex !== undefined ? opResults.get(t.opIndex)?.confirm ?? t.confirm : t.confirm;
            items.push({ todo: t.todo, action: 'add', status: t.status, ...(itemId ? { item: itemId } : {}), ...(changeItem ? { changeItem } : {}), ...(confirm.length ? { confirm } : {}) });
        }
        for (const rm of removals) {
            const rec = () => c.resolver().find(rm.record.quest, String(rm.record.entry.id))!;
            if (rm.answer.status === 'proposalWithdrawn') {
                setCandidateVariables(c, rec(), rm.held.product, { proposedFor: undefined });
                items.push(rm.answer);
                continue;
            }
            const back = moveBackToCandidates(c, { release: target.release, todo: rm.held.entryRef });
            if (!back.ok) { throw Object.assign(new Error(back.error), { code: back.code }); }
            if (changeItemOf(rec().entry)) { c.update(rm.record.quest, String(rm.record.entry.id), { change_item: null }); }
            if (rm.drop && rm.reason) { appendNote(ports, rec(), `dropped from ${target.release}: ${rm.reason}`); }
            items.push({ ...rm.answer, status: rm.drop ? 'dropped' : 'removed' });
        }
        for (const mv of moves) {
            const g = ensureChangeSetGroup(c, { release: mv.to.release, kind: mv.to.kind });
            if (isRefusal(g)) { throw Object.assign(new Error(g.error), { code: g.code }); }
            const moved = moveBetweenChangeSets(c, { release: target.release, to: mv.to.release, todo: mv.held.entryRef });
            if (!moved.ok) { throw Object.assign(new Error(moved.error), { code: moved.code }); }
            const rec = c.resolver().find(mv.record.quest, String(mv.record.entry.id))!;
            const changeItem = mv.to.mode === 'noSpec' ? `${mv.to.release}#${nextCountedItem(ports, mv.to.release, new Set())}` : null;
            if (changeItemOf(rec.entry) || changeItem) { c.update(mv.record.quest, String(mv.record.entry.id), { change_item: changeItem }); }
            items.push({ ...mv.answer, status: 'moved', ...(changeItem ? { changeItem } : {}) });
        }
        for (const x of confirms) {
            if (x.prmItem) {
                items.push({ ...x.answer, status: 'taken' });
                continue;
            }
            const moved = moveToChangeSet(c, { release: target.release, todo: x.held.entryRef });
            if (!moved.ok) { throw Object.assign(new Error(moved.error), { code: moved.code }); }
            const changeItem = target.mode === 'noSpec' ? `${target.release}#${nextCountedItem(ports, target.release, counted)}` : undefined;
            if (changeItem) { c.update(x.record.quest, String(x.record.entry.id), { change_item: changeItem }); }
            setCandidateVariables(c, c.resolver().find(x.record.quest, String(x.record.entry.id))!, x.held.product, { proposedFor: undefined });
            items.push({ ...x.answer, status: 'taken', ...(changeItem ? { changeItem } : {}) });
        }
    } catch (e) {
        restore(ports, saved);
        return { ...refuse((e as { code?: string }).code ?? 'writeFailed', `Nothing was written: ${(e as Error).message}`), items };
    }

    // --- The PRM write ------------------------------------------------------------------------------------------
    if (ops.length) {
        const run = await ports.changeSet(target.quest, target.product, target.version, ops, { dryRun: false, ...(revision ? { expectedRevision: revision } : {}) });
        if (!run.ok || !run.applied) {
            restore(ports, saved);
            return { ...refuse(run.ok ? 'prmRefused' : run.code, `The PRM write failed (${run.ok ? 'not applied' : run.error}); the todo side was restored, nothing changed.`), items: [] };
        }
    }
    return { ok: true, release: target.release, mode: target.mode, items };
}

function appendNote(ports: PlanningPorts, record: LocatedTodo, text: string): void {
    const line = `[${ports.candidates.now()}] ${text}`;
    const notes = str(record.entry.notes) ? `${String(record.entry.notes).replace(/\s+$/, '')}\n${line}` : line;
    ports.candidates.update(record.quest, String(record.entry.id), { notes });
}

// ---------------------------------------------------------------------------
// materialiseChangeSet
// ---------------------------------------------------------------------------

/**
 * When a planned release's folder gets its documents (the release start): every member of its change-set group without
 * a change item becomes a `taken` item of its `PRM` and gets `change_item`; every recorded proposal for it a
 * `proposed` item (the todo moved into the change set). Answers the items written; a `PRM` refusal writes nothing.
 */
export async function materialiseChangeSet(ports: PlanningPorts, release: string): Promise<{ ok: true; release: string; items: PlannedItem[] } | PlanningRefusal> {
    const rel = parseRelease(release ?? '');
    if (!rel) { return refuse('invalidRelease', `"${release}" is no release.`); }
    const p = resolveCandidateProduct(ports.candidates, rel.product);
    if (isRefusal(p)) { return p; }
    const prm = ports.readPrm(p.quest, p.product, rel.version);
    if (!prm) { return refuse('prmMissing', `${p.product}@${rel.version} has no PRM.`); }
    const name = `${p.product}@${rel.version}`;
    const c = ports.candidates;
    const r = c.resolver();
    const all = candidateMemberships(r, c.quests()).filter((m) => m.product === p.product && !!m.record);
    const members = all.filter((m) => m.holder.entry.group_kind === 'change_set' && m.holder.entry.release === name && !changeItemOf(m.record!.entry));
    const proposals = all.filter((m) => m.holder.entry.group_kind !== 'change_set' && entryOf(m.record!.entry.processes as TodoProcessEntry[] | undefined, CANDIDATE_FLOW, p.product)?.variables?.proposedFor === name);
    const entries = [...members.map((m) => ({ m, status: 'taken' as const })), ...proposals.map((m) => ({ m, status: 'proposed' as const }))];
    if (!entries.length) { return { ok: true, release: name, items: [] }; }
    const ops: ChangeSetOp[] = entries.map(({ m, status }) => {
        const category = entryOf(m.record!.entry.processes as TodoProcessEntry[] | undefined, CANDIDATE_FLOW, p.product)?.variables?.category ?? 'B';
        const f = prmFields(ports, m, m.record!, category);
        return { op: 'add', todo: ref(m.record!), category, title: String(m.record!.entry.title ?? m.record!.entry.id), source: f.source, links: f.links, status };
    });
    const dry = await ports.changeSet(p.quest, p.product, rel.version, ops, { dryRun: true });
    if (!dry.ok) { return refuse(dry.code, dry.error); }
    const bad = dry.ops.filter((o) => o.refused);
    if (bad.length) { return refuse('refused', `The PRM refused ${bad.length} item(s): ${bad.map((o) => `${entries[o.index].m.entryRef}: ${o.refused!.message}`).join('; ')}`); }
    const touched = new Set(entries.flatMap(({ m }) => [ref(m.record!), ref(m.holder), m.entryRef, ref(m.candidates)]));
    const cs = findChangeSetGroup(r, p.quest, name);
    if (cs) { touched.add(ref(cs)); }
    const saved = snapshot(ports, touched);
    const items: PlannedItem[] = [];
    try {
        for (const [i, { m, status }] of entries.entries()) {
            const item = dry.ops[i].item!;
            if (status === 'proposed') {
                if (!cs) { ensureChangeSetGroup(c, { release: name, kind: prm.kind, ...(prm.line ? { line: prm.line } : {}) }); }
                const moved = moveToChangeSet(c, { release: name, todo: m.entryRef });
                if (!moved.ok) { throw Object.assign(new Error(moved.error), { code: moved.code }); }
                setCandidateVariables(c, c.resolver().find(m.record!.quest, String(m.record!.entry.id))!, p.product, { proposedFor: undefined });
            }
            c.update(m.record!.quest, String(m.record!.entry.id), { change_item: `${name}#${item}` });
            items.push({ todo: m.entryRef, action: 'add', status, item, changeItem: `${name}#${item}` });
        }
    } catch (e) {
        restore(ports, saved);
        return refuse((e as { code?: string }).code ?? 'writeFailed', `Nothing was written: ${(e as Error).message}`);
    }
    const run = await ports.changeSet(p.quest, p.product, rel.version, ops, { dryRun: false, ...(dry.revision ? { expectedRevision: dry.revision } : {}) });
    if (!run.ok || !run.applied) {
        restore(ports, saved);
        return refuse(run.ok ? 'prmRefused' : run.code, 'The PRM write failed; the todo side was restored, nothing changed.');
    }
    return { ok: true, release: name, items };
}
