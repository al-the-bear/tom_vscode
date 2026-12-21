/**
 * The @TOM PRODUCT side bar's own views (release_cycles 10_rcy7): PRODUCT and CANDIDATES, for the window's selected
 * product.
 *
 * - **PRODUCT:** the product picker (the quest's products, the selected one marked), the product's name, description,
 *   `<product>@<quest>`, folder (marked *not on this machine* when its repository is not cloned) and projects, and its
 *   releases from the release view narrowed to it: in work (light, position), planned, the last released; which of the
 *   buttons whose commands come later (*Start release…*, *Release lines*) can run.
 * - **CANDIDATES:** the product's candidates group as `planReleaseCandidates` lists it, in sections: *proposed* and
 *   *accepted* (and any other candidate flow status) grouped by category, each stage group and the deferred group in a
 *   folded section of its own; each row with title, category, source badge (own, request, issue, feature), a blocked
 *   mark and the release whose change set holds it.
 *
 * A quest without products: "no products" in each. Pure (vscode-free): the handler (handlers/productSidebarViews-
 * handler.ts) gathers the input, media/productSidebar/ draws it. Tested in `__tests__/productSidebarModel.test.ts`.
 */

import type { ProductView, ReleaseLight, ReleaseModel } from './releaseView';
import { RELEASE_LIGHT_ICON } from './releasesTreeModel';

/** The two views' ids. */
export const PRODUCT_SIDEBAR_VIEW_IDS = { product: 'tomAi.product', candidates: 'tomAi.productCandidates' } as const;
export type ProductSidebarMode = keyof typeof PRODUCT_SIDEBAR_VIEW_IDS;

/** A product as the quest's record lists it. */
export interface SidebarProductRecord { id: string; name: string; description?: string; folder?: string; projects?: string[] }

export interface SidebarEmptyState { kind: 'noQuest' | 'noProducts' | 'noSelection'; text: string }

export interface ProductReleaseRow { ref: string; quest: string; version: string; status: string; light: ReleaseLight; lightLabel: string; position?: string; kind?: string }

export interface ProductState {
    mode: 'product';
    quest: string;
    picker: Array<{ ref: string; name: string; selected: boolean }>;
    empty?: SidebarEmptyState;
    product?: {
        ref: string;
        product: string;
        name: string;
        description?: string;
        folder?: string;
        /** The folder's repository is not cloned here (its name). */
        notOnThisMachine?: string;
        projects: string[];
        inWork: ProductReleaseRow[];
        planned: ProductReleaseRow[];
        lastReleased?: ProductReleaseRow;
        releasedTotal: number;
    };
    /** The buttons whose commands come with later work: enabled once their command is registered. */
    buttons: { startRelease: boolean; releaseLines: boolean };
}

/** A candidate as `planReleaseCandidates` answers it (services/releasePlanning.ts `CandidateAssessment`). */
export interface CandidateInput {
    member: string;
    record?: string;
    holder: string;
    holderKind: 'candidates' | 'stage' | 'deferred' | 'change_set' | 'group';
    release?: string;
    title?: string;
    status?: string;
    issue?: boolean;
    flow?: string;
    variables?: Record<string, string>;
    category?: string;
    blockedBy?: string[];
    problems?: string[];
}

export interface CandidateRowView {
    member: string;
    record?: string;
    title: string;
    category: string;
    categoryName: string;
    source: 'own' | 'request' | 'issue' | 'feature';
    sourceDetail?: string;
    blockedBy: string[];
    /** The release whose change set holds it. */
    release?: string;
    flow: string;
    status?: string;
    problems: string[];
}

export interface CandidateSection {
    key: string;
    title: string;
    folded: boolean;
    /** The rows by category (`A` … `F`, `?` for none), in that order. */
    groups: Array<{ category: string; categoryName: string; rows: CandidateRowView[] }>;
    count: number;
}

export interface CandidatesState {
    mode: 'candidates';
    quest: string;
    empty?: SidebarEmptyState | { kind: 'noCandidates'; text: string } | { kind: 'error'; text: string };
    product?: { ref: string; name: string };
    group?: string;
    sections: CandidateSection[];
}

/** The category names (services/releasePlanning.ts `CATEGORY_NAMES`), `?` for none. */
// eslint-disable-next-line @typescript-eslint/naming-convention -- the keys are the category letters
const CATEGORY_NAMES: Readonly<Record<string, string>> = { A: 'aRequest', B: 'bInternal', C: 'cFeature', D: 'dFix', E: 'eCoreIdea', F: 'fDefect', '?': 'no category' };
const CATEGORY_ORDER = ['A', 'B', 'C', 'D', 'E', 'F', '?'];
/** The candidate flow's statuses shown first, in this order; others follow by name. */
const FLOW_ORDER = ['proposed', 'accepted'];

const emptyOf = (quest: string, products: number, selected: boolean): SidebarEmptyState | undefined => {
    if (!quest) { return { kind: 'noQuest', text: 'No quest is open in this window.' }; }
    if (!products) { return { kind: 'noProducts', text: 'No products: this quest records none (PRODUCT MANAGEMENT adds one).' }; }
    if (!selected) { return { kind: 'noSelection', text: 'No product selected: pick one.' }; }
    return undefined;
};

function releaseRow(r: ReleaseModel): ProductReleaseRow {
    const p = r.releaseTodo?.process;
    const kind = typeof r.prm?.release.kind === 'string' ? r.prm.release.kind : undefined;
    return {
        ref: r.ref, quest: r.quest, version: r.version, status: r.prmStatus ?? r.status, light: r.light, lightLabel: RELEASE_LIGHT_ICON[r.light].label,
        ...(p ? { position: p.completed ? 'completed' : `${p.phase} › ${p.step}` } : {}), ...(kind ? { kind } : {}),
    };
}

export interface ProductInput {
    quest: string;
    products: SidebarProductRecord[];
    /** The selected product's id (of this quest), when one is selected. */
    selected?: string;
    /** The release view's entry of the selected product. */
    view?: ProductView;
    commands: { startRelease: boolean; releaseLines: boolean };
}

/** PRODUCT's state. */
export function buildProductState(input: ProductInput): ProductState {
    const picker = input.products.map((p) => ({ ref: `${p.id}@${input.quest}`, name: p.name, selected: p.id === input.selected }));
    const record = input.products.find((p) => p.id === input.selected);
    const empty = emptyOf(input.quest, input.products.length, !!record);
    const base: ProductState = { mode: 'product', quest: input.quest, picker, buttons: { ...input.commands } };
    if (empty || !record) { return { ...base, empty: empty ?? { kind: 'noSelection', text: 'No product selected: pick one.' } }; }
    const v = input.view;
    const released = v?.released ?? [];
    return {
        ...base,
        product: {
            ref: `${record.id}@${input.quest}`, product: record.id, name: record.name,
            ...(record.description ? { description: record.description } : {}), ...(record.folder ? { folder: record.folder } : {}),
            ...(v?.marks.includes('notOnThisMachine') ? { notOnThisMachine: v.repository ?? 'its repository' } : {}),
            projects: record.projects ?? [],
            inWork: (v?.inWork ?? []).map(releaseRow),
            planned: (v?.planned ?? []).map(releaseRow),
            ...(released.length ? { lastReleased: releaseRow(released[0]) } : {}),
            releasedTotal: v?.releasedTotal ?? 0,
        },
    };
}

/** Where a candidate comes from: an accepted issue, a request of another quest, a stage feature, else the quest's own. */
function sourceOf(c: CandidateInput): Pick<CandidateRowView, 'source' | 'sourceDetail'> {
    const v = c.variables ?? {};
    if (c.issue || v.source) { return { source: 'issue', ...(v.source ? { sourceDetail: v.source } : {}) }; }
    if (v.requesterQuest) { return { source: 'request', sourceDetail: v.requesterQuest + (v.requesterRelease ? ` (${v.requesterRelease})` : '') }; }
    if (c.holderKind === 'stage' || c.holderKind === 'deferred') { return { source: 'feature' }; }
    return { source: 'own' };
}

function rowOf(c: CandidateInput): CandidateRowView {
    const category = c.category && CATEGORY_NAMES[c.category] ? c.category : '?';
    return {
        member: c.member, ...(c.record ? { record: c.record } : {}), title: c.title ?? c.member, category, categoryName: CATEGORY_NAMES[category],
        ...sourceOf(c), blockedBy: c.blockedBy ?? [], ...(c.holderKind === 'change_set' && c.release ? { release: c.release } : {}),
        flow: c.flow ?? 'none', ...(c.status ? { status: c.status } : {}), problems: c.problems ?? [],
    };
}

function byCategory(rows: CandidateRowView[]): CandidateSection['groups'] {
    return CATEGORY_ORDER.map((category) => ({ category, categoryName: CATEGORY_NAMES[category], rows: rows.filter((r) => r.category === category) })).filter((g) => g.rows.length);
}

export interface CandidatesInput {
    quest: string;
    products: SidebarProductRecord[];
    selected?: string;
    /** `planReleaseCandidates`' answer for the selected product, or its refusal. */
    listed?: { ok: true; candidates: CandidateInput[]; group?: string } | { ok: false; code?: string; error: string };
    /** A stage or deferred group's title, by its `<quest>/<id>`. */
    holderTitle?(ref: string): string | undefined;
}

/** CANDIDATES' state. */
export function buildCandidatesState(input: CandidatesInput): CandidatesState {
    const record = input.products.find((p) => p.id === input.selected);
    const empty = emptyOf(input.quest, input.products.length, !!record);
    const base: CandidatesState = { mode: 'candidates', quest: input.quest, sections: [] };
    if (empty || !record) { return { ...base, empty: empty ?? { kind: 'noSelection', text: 'No product selected: pick one.' } }; }
    const product = { ref: `${record.id}@${input.quest}`, name: record.name };
    const listed = input.listed;
    if (!listed) { return { ...base, product, empty: { kind: 'noCandidates', text: 'No candidates yet.' } }; }
    if (!listed.ok) {
        return listed.code === 'noCandidatesGroup' ? { ...base, product, empty: { kind: 'noCandidates', text: 'No candidates yet.' } } : { ...base, product, empty: { kind: 'error', text: listed.error } };
    }
    if (!listed.group && !listed.candidates.length) { return { ...base, product, empty: { kind: 'noCandidates', text: 'No candidates yet.' } }; }
    const main = listed.candidates.filter((c) => c.holderKind === 'candidates' || c.holderKind === 'change_set' || c.holderKind === 'group');
    const flows = [...new Set(main.map((c) => c.flow ?? 'none'))].sort((a, b) => {
        const ia = FLOW_ORDER.indexOf(a); const ib = FLOW_ORDER.indexOf(b);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
    const sections: CandidateSection[] = flows.map((flow) => {
        const rows = main.filter((c) => (c.flow ?? 'none') === flow).map(rowOf);
        return { key: `flow:${flow}`, title: flow, folded: false, groups: byCategory(rows), count: rows.length };
    });
    const scoped = (kind: 'stage' | 'deferred'): void => {
        const holders = [...new Set(listed.candidates.filter((c) => c.holderKind === kind).map((c) => c.holder))].sort();
        for (const h of holders) {
            const rows = listed.candidates.filter((c) => c.holderKind === kind && c.holder === h).map(rowOf);
            const title = input.holderTitle?.(h) ?? (kind === 'deferred' ? 'Deferred features' : h);
            sections.push({ key: `${kind}:${h}`, title, folded: true, groups: byCategory(rows), count: rows.length });
        }
    };
    scoped('stage');
    scoped('deferred');
    return { ...base, product, ...(listed.group ? { group: listed.group } : {}), sections };
}
