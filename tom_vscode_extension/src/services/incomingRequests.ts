/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * INCOMING REQUESTS (release_cycles 08a_rcy4): what the @TOM PRODUCT view (handlers/incomingRequests-handler.ts)
 * shows and does, vscode-free.
 *
 * - **{@link incomingRequests}:** every member of the product's candidates group whose candidate flow
 *   (`candidate@<product>`) is `proposed`, oldest first (when it was proposed, else when its record was created), with
 *   the requesting quest and release, the needed-by dates, the category, an agent's recommendation and the body.
 * - **{@link sentRequests}:** the requests this quest made elsewhere — its own todos a pointer in another quest's
 *   candidates group names, and the pointers it holds to candidates filed in another quest — with the provider
 *   (`<product>@<quest>`), the candidate status and, once taken, the change item. By default only those of the selected
 *   product: a todo of this quest carrying the product, or a request naming one of its releases; `wholeQuest` lists
 *   every one.
 * - **Actions,** each the user's own and through services/releasePlanning.ts: {@link acceptRequest},
 *   {@link refuseRequest} (its reason to the notes), {@link withdrawRequest} (the candidate flow `withdrawn` while not
 *   taken; once the record carries `change_item`, a message to the provider's release master instead).
 *
 * Tested in `__tests__/incomingRequests.test.ts`.
 */

import { CANDIDATE_FLOW, candidateMemberships, membershipOf, resolveCandidateProduct, setCandidateFlow, type CandidateMembership } from './releaseCandidates';
import { decideCandidate, type PlanningPorts } from './releasePlanning';
import { entryOf } from '../utils/processItem';
import { qualifyMember } from '../utils/todoResolver';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';

const ref = (t: { quest: string; entry: Record<string, unknown> }): string => `${t.quest}/${String(t.entry.id)}`;
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

export interface IncomingRequest {
    /** The member as the candidates group names it (`<quest>/<id>`, a pointer's own id). */
    member: string;
    /** The record (`<quest>/<id>`). */
    record: string;
    title: string;
    requesterQuest?: string;
    /** `<product>@<version>`. */
    requesterRelease?: string;
    neededBy?: { release?: string; byContract?: string; byImplementation?: string };
    category?: string;
    reason?: string;
    recommendation?: { decision: string; reason?: string };
    /** When it was proposed (the flow's first move), else when its record was created. */
    since?: string;
    body?: unknown;
    bodyType?: string;
}

export interface SentRequest {
    /** The todo of this quest the request is about (`<quest>/<id>`): its own todo, or its pointer. */
    todo: string;
    record: string;
    title: string;
    /** `<product>@<quest>`. */
    provider: string;
    status: string;
    changeItem?: string;
    /** Whether Withdraw sets the flow (not taken), or sends a message to the release master (taken); undefined: no withdraw (refused or withdrawn already). */
    withdraw?: 'flow' | 'message';
}

function vars(m: CandidateMembership): Record<string, string> {
    return entryOf(m.record?.entry.processes as TodoProcessEntry[] | undefined, CANDIDATE_FLOW, m.product)?.variables ?? {};
}

function flowOf(m: CandidateMembership): TodoProcessEntry | undefined {
    return entryOf(m.record?.entry.processes as TodoProcessEntry[] | undefined, CANDIDATE_FLOW, m.product);
}

/** The proposed requests of a product (see the module comment). */
export function incomingRequests(ports: PlanningPorts, productRef: string): { ok: true; quest: string; product: string; requests: IncomingRequest[] } | { ok: false; code: string; error: string } {
    const c = ports.candidates;
    const p = resolveCandidateProduct(c, productRef);
    if (!('quest' in p)) { return p; }
    const all = candidateMemberships(c.resolver(), c.quests()).filter((m) => m.product === p.product && m.candidates.quest === p.quest && !!m.record);
    const requests = all
        .filter((m) => flowOf(m)?.status === 'proposed' && m.holder.entry.group_kind !== 'change_set')
        .map((m): IncomingRequest => {
            const v = vars(m);
            const e = m.record!.entry;
            const since = flowOf(m)?.history?.[0]?.at ?? str(e.created);
            return {
                member: m.entryRef, record: ref(m.record!), title: String(e.title ?? m.record!.entry.id),
                ...(v.requesterQuest ? { requesterQuest: v.requesterQuest } : {}),
                ...(v.requesterRelease ? { requesterRelease: v.requesterRelease } : {}),
                ...(v.neededByRelease || v.neededByContract || v.neededByImplementation
                    ? { neededBy: { ...(v.neededByRelease ? { release: v.neededByRelease } : {}), ...(v.neededByContract ? { byContract: v.neededByContract } : {}), ...(v.neededByImplementation ? { byImplementation: v.neededByImplementation } : {}) } }
                    : {}),
                ...(v.category ? { category: v.category } : {}),
                ...(v.reason ? { reason: v.reason } : {}),
                ...(v.recommendation ? { recommendation: { decision: v.recommendation, ...(v.recommendationReason ? { reason: v.recommendationReason } : {}) } } : {}),
                ...(since ? { since } : {}),
                ...(e.body !== undefined ? { body: e.body, ...(str(e.body_type) ? { bodyType: String(e.body_type) } : {}) } : {}),
            };
        })
        .sort((a, b) => (Date.parse(a.since ?? '') || Infinity) - (Date.parse(b.since ?? '') || Infinity) || a.member.localeCompare(b.member));
    return { ok: true, quest: p.quest, product: p.product, requests };
}

/** The requests `quest` made elsewhere (see the module comment); `product` the selected product's id. */
export function sentRequests(ports: PlanningPorts, quest: string, product: string | undefined, wholeQuest: boolean): SentRequest[] {
    const c = ports.candidates;
    const r = c.resolver();
    const memberships = candidateMemberships(r, c.quests()).filter((m) => !!m.record && m.candidates.quest !== quest);
    const out: SentRequest[] = [];
    const seen = new Set<string>();
    const push = (m: CandidateMembership, todo: string, ownProduct: unknown): void => {
        const record = ref(m.record!);
        if (seen.has(record)) { return; }
        const v = vars(m);
        const forProduct = !!product && (ownProduct === product || (v.requesterRelease ?? v.neededByRelease ?? '').split('@')[0] === product);
        if (!wholeQuest && !forProduct) { return; }
        seen.add(record);
        const status = flowOf(m)?.status ?? 'proposed';
        const changeItem = str(m.record!.entry.change_item);
        out.push({
            todo, record, title: String(m.record!.entry.title ?? m.record!.entry.id), provider: `${m.product}@${m.candidates.quest}`, status,
            ...(changeItem ? { changeItem } : {}),
            ...(changeItem ? { withdraw: 'message' as const } : status === 'proposed' || status === 'accepted' ? { withdraw: 'flow' as const } : {}),
        });
    };
    // This quest's own todos a pointer in another quest's candidates group names.
    for (const m of memberships.filter((x) => x.record!.quest === quest)) { push(m, ref(m.record!), m.record!.entry.product); }
    // The pointers this quest holds to candidates filed in another quest.
    for (const t of r.liveEntries(quest).filter((x) => typeof x.entry.ref === 'string')) {
        const [q, id] = qualifyMember(String(t.entry.ref), quest);
        const m = membershipOf(memberships, r, q, id);
        if (m && m.record!.quest !== quest) { push(m, ref(t), undefined); }
    }
    return out;
}

/** The membership of `member` (`<quest>/<id>`, as {@link IncomingRequest.member} or a record) in the product's candidates. */
function held(ports: PlanningPorts, member: string): CandidateMembership | undefined {
    const c = ports.candidates;
    const r = c.resolver();
    const slash = member.indexOf('/');
    return slash > 0 ? membershipOf(candidateMemberships(r, c.quests()), r, member.slice(0, slash), member.slice(slash + 1)) : undefined;
}

/** Accept a request (your own action). */
export function acceptRequest(ports: PlanningPorts, input: { product: string; member: string; quest: string }) {
    return decideCandidate(ports, { product: input.product, candidate: input.member, decision: 'accept' }, { actor: 'user', quest: input.quest });
}

/** Refuse a request with its reason (your own action; the reason goes to the notes). */
export function refuseRequest(ports: PlanningPorts, input: { product: string; member: string; quest: string; reason: string }) {
    return decideCandidate(ports, { product: input.product, candidate: input.member, decision: 'refuse', reason: input.reason }, { actor: 'user', quest: input.quest });
}

export type WithdrawResult =
    | { ok: true; how: 'flow'; record: string }
    | { ok: true; how: 'message'; record: string; changeItem: string; delivered: boolean }
    | { ok: false; code: string; error: string };

/**
 * Withdraw a request this quest made: the candidate flow `withdrawn` while it is not taken; once the record carries
 * `change_item`, a message to the release master of the provider's release (`sendToReleaseMaster`), where the drop
 * is decided.
 */
export async function withdrawRequest(
    ports: PlanningPorts,
    input: { record: string; quest: string },
    sendToReleaseMaster: (providerQuest: string, release: string, text: string, data: Record<string, unknown>) => Promise<boolean>,
): Promise<WithdrawResult> {
    const m = held(ports, input.record);
    if (!m?.record) { return { ok: false, code: 'notACandidate', error: `${input.record} is no candidate of another quest.` }; }
    const changeItem = str(m.record.entry.change_item);
    if (changeItem) {
        const release = changeItem.split('#')[0];
        const text = `Quest ${input.quest} withdraws its request ${ref(m.record)} ("${String(m.record.entry.title ?? '')}"), taken as the change item ${changeItem}: decide whether the item is dropped (tomAi_planChangeSet remove with its reason).`;
        const delivered = await sendToReleaseMaster(m.candidates.quest, release, text, { kind: 'requestWithdrawn', record: ref(m.record), changeItem, requester: input.quest });
        return { ok: true, how: 'message', record: ref(m.record), changeItem, delivered };
    }
    const moved = setCandidateFlow(ports.candidates, { product: m.product, todo: ref(m.record), status: 'withdrawn', by: 'user', note: `withdrawn by quest ${input.quest}` });
    return moved.ok ? { ok: true, how: 'flow', record: moved.record } : { ok: false, code: moved.code, error: moved.error };
}

/** What the view draws (handlers/incomingRequests-handler.ts posts it). */
export interface IncomingRequestsState {
    quest: string;
    view: 'noProducts' | 'pick' | 'requests';
    products: Array<{ ref: string; name: string }>;
    product?: { ref: string; name: string };
    tab: 'incoming' | 'sent';
    wholeQuest: boolean;
    incoming: Array<Omit<IncomingRequest, 'body' | 'bodyType'> & { body?: { kind: string; text: string } }>;
    sent: SentRequest[];
    error?: string;
}

/**
 * The view's state: with no product selected the products to pick (or *no products*); else the selected product's
 * incoming requests (their body through `bodyView`, the readable rendition of an interface extract) and the requests
 * this quest sent.
 */
export function incomingRequestsState(ports: PlanningPorts, input: {
    quest: string;
    products: Array<{ ref: string; name: string }>;
    selected?: { ref: string; product: string; name: string };
    tab: 'incoming' | 'sent';
    wholeQuest: boolean;
    bodyView(body: unknown, bodyType: string | undefined): { kind: string; text: string } | undefined;
}): IncomingRequestsState {
    const base: IncomingRequestsState = { quest: input.quest, view: 'requests', products: input.products, tab: input.tab, wholeQuest: input.wholeQuest, incoming: [], sent: [] };
    if (!input.selected) { return { ...base, view: input.products.length ? 'pick' : 'noProducts' }; }
    const incoming = incomingRequests(ports, input.selected.ref);
    return {
        ...base,
        product: { ref: input.selected.ref, name: input.selected.name },
        incoming: incoming.ok ? incoming.requests.map((r) => {
            const { body, bodyType, ...rest } = r;
            const view = body !== undefined ? input.bodyView(body, bodyType) : undefined;
            return { ...rest, ...(view ? { body: view } : {}) };
        }) : [],
        sent: input.quest ? sentRequests(ports, input.quest, input.selected.product, input.wholeQuest) : [],
        ...(incoming.ok ? {} : { error: incoming.error }),
    };
}
