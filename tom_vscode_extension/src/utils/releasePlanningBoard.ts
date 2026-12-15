/**
 * The RELEASE PLANNING board (release_cycles 08a_rcy3): the pure model of the kanban page
 * (handlers/releasePlanning-handler.ts, media/releasePlanning/).
 *
 * - **The candidates column:** a tree — one section per stage group with its features, the deferred features, the
 *   accepted issues, the requests (with the requesting quest), the own todos. Each card: title, category (proposed,
 *   or confirmed once taken), source badge, a blocked mark naming what blocks it, the needed-by dates, its age.
 * - **One column per release of the product that is planned or in work**, in version order (an emergency marked):
 *   the header — version, kind, line, path, status, the categories its kind takes; the cards — the members of its
 *   change set and the items of its `PRM`, each with its `CI` id once written, category, `PRM` status and a level
 *   mark ({@link levelMarks}: `ciNoTodo`, `ciTodoNotInSet`, `ciStateMismatch`, `ciTwoTodos`); an agent's proposal
 *   (a `proposed` item, or `proposedFor` on a candidate) as a proposal card.
 * - **The moves** each card may make ({@link allowedMove}), computed for every target column so the page refuses a
 *   move with its reason before it posts it: a candidate onto a release takes it (accepted, its kind takes the
 *   category, a C feature not blocked); a card back to the candidates takes it out (from `specified` on a drop you
 *   confirm); between two releases moves it.
 *
 * Pure. Tested in `__tests__/releasePlanningBoard.test.ts`.
 */

/** The categories each release kind takes (the runtime's `K_RELEASE_CATEGORY_TABLE`; mirrored by services/releasePlanning.ts). */
export const KIND_CATEGORIES: Readonly<Record<string, readonly string[]>> = {
    initial: [], emergency: ['D', 'F'], patch: ['A', 'D', 'F'], minor: ['A', 'B', 'C', 'D', 'F'], major: ['A', 'B', 'C', 'D', 'E', 'F'],
};

/** The `PRM` category names and their letters. */
const LETTER: Readonly<Record<string, string>> = { aRequest: 'A', bInternal: 'B', cFeature: 'C', dFix: 'D', eCoreIdea: 'E', fDefect: 'F' };
const CHANGED = new Set(['specified', 'realized', 'delivered']);
const LEFT = new Set(['dropped', 'moved', 'removed']);
const OPEN_RELEASE = new Set(['planned', 'inWork']);

/** A candidate as the planning service lists it (services/releaseCandidates.ts `CandidateRow`, with its category). */
export interface BoardCandidate {
    member: string;
    record?: string;
    holder: string;
    holderKind: string;
    release?: string;
    title?: string;
    status?: string;
    created?: string;
    due?: string;
    issue?: boolean;
    flow?: string;
    variables?: Record<string, string>;
    category?: string;
    blockedBy?: string[];
    problems?: string[];
}

/** A release of the product: its `PRM` (none for a product without a specification) or its change-set group's plan. */
export interface BoardRelease {
    release: string;
    version: string;
    kind: string;
    line?: string;
    status: string;
    /** The release folder, workspace-relative. */
    path?: string;
    /** The `PRM`'s change items; undefined without a `PRM`. */
    items?: Array<{ id: string; todo?: string; status?: string; category?: string }>;
    /** Whether the release has a release todo (it started: a planned release that started is not abandoned). */
    started?: boolean;
}

/** A todo carrying a `change_item` of one of the product's releases. */
export interface BoardChangeItemTodo {
    record: string;
    title?: string;
    changeItem: string;
}

export interface BoardInput {
    quest: string;
    product: string;
    products: string[];
    candidates: BoardCandidate[];
    releases: BoardRelease[];
    changeItemTodos: BoardChangeItemTodo[];
    /** `YYYY-MM-DD`, for the ages. */
    today: string;
    /** Whether the tools behind Start release and Sync from specification exist in this build. */
    tools?: { startRelease?: boolean; syncSpecTodos?: boolean };
}

export type SourceBadge = 'request' | 'specification' | 'issue' | 'own';

export interface BoardCard {
    /** The card's key: the member as the candidates group writes it (`<quest>/<id>`), else the record. */
    key: string;
    /** The todo the moves name (`<quest>/<id>`). */
    todo: string;
    record?: string;
    title: string;
    category?: string;
    /** The category is confirmed once the candidate is taken (it has a change item). */
    categoryConfirmed: boolean;
    source: SourceBadge;
    requester?: string;
    blockedBy?: string[];
    neededBy?: { release: string; byContract?: string; byImplementation?: string };
    /** Days since the record was created. */
    age?: number;
    due?: string;
    flow?: string;
    /** In a release column: its `CI` id, its `PRM` status, a proposal card, its level marks. */
    ci?: string;
    prmStatus?: string;
    proposal?: boolean;
    level?: string[];
    problems?: string[];
    /** Every other column's id → null (the move is allowed), or the reason it is refused; `asks` names targets that ask you first. */
    targets: Record<string, string | null>;
    asks?: string[];
}

export interface CandidateSection {
    id: string;
    label: string;
    kind: 'stage' | 'deferred' | 'issues' | 'requests' | 'own';
    cards: BoardCard[];
}

export interface ReleaseColumn {
    id: string;
    release: string;
    version: string;
    kind: string;
    line?: string;
    status: string;
    path?: string;
    accepts: readonly string[];
    planned: boolean;
    emergency: boolean;
    started: boolean;
    cards: BoardCard[];
    proposals: number;
}

export interface PlanningBoard {
    quest: string;
    product: string;
    products: string[];
    showProductPicker: boolean;
    candidates: { id: 'candidates'; sections: CandidateSection[] };
    columns: ReleaseColumn[];
    tools: { startRelease: boolean; syncSpecTodos: boolean };
}

export const CANDIDATES_COLUMN = 'candidates';

/** `a minor`, `an emergency`. */
const an = (word: string): string => `${/^[aeiou]/i.test(word) ? 'an' : 'a'} ${word}`;

/** `1.10.0` after `1.9.0`. */
function compareVersions(a: string, b: string): number {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) { if ((pa[i] ?? 0) !== (pb[i] ?? 0)) { return (pa[i] ?? 0) - (pb[i] ?? 0); } }
    return 0;
}

function days(from: string | undefined, today: string): number | undefined {
    if (!from) { return undefined; }
    const a = Date.parse(from.slice(0, 10));
    const b = Date.parse(today);
    return Number.isNaN(a) || Number.isNaN(b) ? undefined : Math.max(0, Math.round((b - a) / 86_400_000));
}

function sourceOf(c: BoardCandidate): SourceBadge {
    if (c.variables?.requesterQuest) { return 'request'; }
    if (c.issue) { return 'issue'; }
    if (c.holderKind === 'stage' || c.holderKind === 'deferred' || c.category === 'C') { return 'specification'; }
    return 'own';
}

/**
 * The level marks of a release's items against its todos (the double check's `ci*` codes): `ciNoTodo` (an item names
 * no todo carrying it), `ciTwoTodos` (two todos carry it), `ciStateMismatch` (a dropped, moved or removed item whose
 * todo still carries it), `ciTodoNotInSet` (a todo carries an item the `PRM` does not hold, or is not in the release's
 * change set). Keyed by the todo record (`<quest>/<id>`), and by `#<item>` for an item without one.
 */
export function levelMarks(release: BoardRelease, todos: readonly BoardChangeItemTodo[], members: ReadonlySet<string>): Map<string, string[]> {
    const marks = new Map<string, string[]>();
    const add = (key: string, code: string): void => { marks.set(key, [...new Set([...(marks.get(key) ?? []), code])]); };
    const carriers = todos.filter((t) => t.changeItem.startsWith(`${release.release}#`));
    const items = release.items ?? [];
    for (const item of items) {
        const holders = carriers.filter((t) => t.changeItem === `${release.release}#${item.id}`);
        if (!holders.length) {
            if (!LEFT.has(item.status ?? '')) { add(item.todo ?? `#${item.id}`, 'ciNoTodo'); }
            continue;
        }
        if (holders.length > 1) { for (const h of holders) { add(h.record, 'ciTwoTodos'); } }
        for (const h of holders) {
            if (LEFT.has(item.status ?? '')) { add(h.record, 'ciStateMismatch'); }
            if (!members.has(h.record)) { add(h.record, 'ciTodoNotInSet'); }
        }
    }
    if (release.items) {
        for (const t of carriers) {
            if (!items.some((i) => t.changeItem === `${release.release}#${i.id}`)) { add(t.record, 'ciTodoNotInSet'); }
        }
    }
    return marks;
}

/**
 * Whether a card may move from column `from` to `to`, and why not; `asks`: the move is yours to confirm first (a drop
 * or a move of an item from `specified` on).
 */
export function allowedMove(card: Pick<BoardCard, 'flow' | 'category' | 'blockedBy' | 'prmStatus' | 'proposal'>, from: string, to: ReleaseColumn | typeof CANDIDATES_COLUMN, fromColumn?: ReleaseColumn): { ok: boolean; reason?: string; asks?: boolean } {
    const toId = to === CANDIDATES_COLUMN ? CANDIDATES_COLUMN : to.id;
    if (from === toId) { return { ok: false, reason: 'it is in this column already' }; }
    if (to === CANDIDATES_COLUMN) {
        if (card.prmStatus && LEFT.has(card.prmStatus)) { return { ok: false, reason: `its item is ${card.prmStatus} already` }; }
        return { ok: true, asks: CHANGED.has(card.prmStatus ?? '') };
    }
    if (from === CANDIDATES_COLUMN || card.proposal) {
        if (card.flow !== 'accepted') { return { ok: false, reason: `it is ${card.flow ?? 'without a candidate flow'}, not accepted` }; }
        const category = card.category ?? 'B';
        if (!to.accepts.includes(category)) { return { ok: false, reason: `${an(to.kind)} release takes no category ${category}` }; }
        if (category === 'C' && card.blockedBy?.length) { return { ok: false, reason: `it is blocked by ${card.blockedBy.join(', ')}` }; }
        return { ok: true };
    }
    // Between two releases.
    if (card.prmStatus && LEFT.has(card.prmStatus)) { return { ok: false, reason: `its item is ${card.prmStatus} already` }; }
    const category = card.category ?? 'B';
    if (!to.accepts.includes(category)) { return { ok: false, reason: `${an(to.kind)} release takes no category ${category}` }; }
    if (!to.planned && fromColumn && !fromColumn.planned && CHANGED.has(card.prmStatus ?? '')) {
        return { ok: false, reason: `${to.release} is in work: an item from specified on moves to a planned release` };
    }
    return { ok: true, asks: CHANGED.has(card.prmStatus ?? '') };
}

/** The board of `input.product` (see the module comment). */
export function buildPlanningBoard(input: BoardInput): PlanningBoard {
    const open = input.releases.filter((r) => OPEN_RELEASE.has(r.status)).sort((a, b) => compareVersions(a.version, b.version));
    const columns: ReleaseColumn[] = open.map((r) => ({
        id: `release:${r.release}`, release: r.release, version: r.version, kind: r.kind, ...(r.line ? { line: r.line } : {}), status: r.status,
        ...(r.path ? { path: r.path } : {}), accepts: KIND_CATEGORIES[r.kind] ?? [], planned: r.status === 'planned', emergency: r.kind === 'emergency',
        started: r.started === true, cards: [], proposals: 0,
    }));
    const baseCard = (c: BoardCandidate): BoardCard => {
        const v = c.variables ?? {};
        return {
            key: c.member, todo: c.record ?? c.member, targets: {}, ...(c.record ? { record: c.record } : {}), title: c.title ?? c.record ?? c.member,
            ...(c.category ? { category: c.category } : {}), categoryConfirmed: false, source: sourceOf(c),
            ...(v.requesterQuest ? { requester: v.requesterQuest + (v.requesterRelease ? ` (${v.requesterRelease})` : '') } : {}),
            ...(c.blockedBy?.length ? { blockedBy: c.blockedBy } : {}),
            ...(v.neededByRelease ? { neededBy: { release: v.neededByRelease, ...(v.neededByContract ? { byContract: v.neededByContract } : {}), ...(v.neededByImplementation ? { byImplementation: v.neededByImplementation } : {}) } } : {}),
            ...(days(c.created, input.today) !== undefined ? { age: days(c.created, input.today) } : {}),
            ...(c.due ? { due: c.due } : {}), ...(c.flow ? { flow: c.flow } : {}), ...(c.problems?.length ? { problems: c.problems } : {}),
        };
    };

    // The release columns: change-set members and proposals, then the PRM items without a member.
    const membersOf = new Map<string, Set<string>>();
    for (const c of input.candidates) {
        if (c.holderKind === 'change_set' && c.release) {
            if (!membersOf.has(c.release)) { membersOf.set(c.release, new Set()); }
            membersOf.get(c.release)!.add(c.record ?? c.member);
        }
    }
    for (const col of columns) {
        const release = open.find((r) => r.release === col.release)!;
        const members = membersOf.get(col.release) ?? new Set<string>();
        const marks = levelMarks(release, input.changeItemTodos, members);
        const carrierOf = (record: string): BoardChangeItemTodo | undefined => input.changeItemTodos.find((t) => t.record === record && t.changeItem.startsWith(`${col.release}#`));
        for (const c of input.candidates.filter((x) => x.holderKind === 'change_set' && x.release === col.release)) {
            const record = c.record ?? c.member;
            const carrier = carrierOf(record);
            const ci = carrier?.changeItem.split('#')[1];
            const item = release.items?.find((i) => i.id === ci) ?? release.items?.find((i) => i.todo === record);
            const card: BoardCard = {
                ...baseCard(c), categoryConfirmed: !!ci, ...(ci ? { ci } : {}),
                ...(item?.category && LETTER[item.category] ? { category: LETTER[item.category] } : {}),
                prmStatus: item?.status ?? (col.planned ? 'planned' : 'taken'),
                proposal: item?.status === 'proposed', level: marks.get(record) ?? [],
            };
            col.cards.push(card);
        }
        for (const c of input.candidates.filter((x) => x.holderKind !== 'change_set' && x.variables?.proposedFor === col.release)) {
            col.cards.push({ ...baseCard(c), proposal: true, prmStatus: 'proposed', level: [] });
        }
        for (const item of release.items ?? []) {
            if (LEFT.has(item.status ?? '') && !marks.has(item.todo ?? '')) { continue; }
            const record = input.changeItemTodos.find((t) => t.changeItem === `${col.release}#${item.id}`)?.record ?? item.todo;
            if (record && col.cards.some((k) => k.todo === record)) { continue; }
            const title = input.changeItemTodos.find((t) => t.record === record)?.title;
            col.cards.push({
                key: record ?? `#${item.id}`, todo: record ?? '', targets: {}, ...(record ? { record } : {}), title: title ?? record ?? item.id,
                ...(LETTER[item.category ?? ''] ? { category: LETTER[item.category!] } : {}), categoryConfirmed: true, source: 'own',
                ci: item.id, prmStatus: item.status, proposal: item.status === 'proposed', level: marks.get(record ?? `#${item.id}`) ?? marks.get(`#${item.id}`) ?? [],
            });
        }
        col.proposals = col.cards.filter((k) => k.proposal).length;
    }

    // The candidates column: the tree.
    const sections = new Map<string, CandidateSection>();
    const section = (id: string, label: string, kind: CandidateSection['kind']): CandidateSection => {
        if (!sections.has(id)) { sections.set(id, { id, label, kind, cards: [] }); }
        return sections.get(id)!;
    };
    const free = input.candidates.filter((c) => c.holderKind !== 'change_set' && c.status !== 'group');
    for (const c of free) {
        const card = baseCard(c);
        if (c.holderKind === 'stage') { section(`stage:${c.holder}`, stageLabel(c.holder, input.candidates), 'stage').cards.push(card); }
        else if (c.holderKind === 'deferred') { section('deferred', 'Deferred features', 'deferred').cards.push(card); }
        else if (card.source === 'issue') { section('issues', 'Accepted issues', 'issues').cards.push(card); }
        else if (card.source === 'request') { section('requests', 'Requests', 'requests').cards.push(card); }
        else { section('own', 'Own todos', 'own').cards.push(card); }
    }
    const order = ['stage', 'deferred', 'issues', 'requests', 'own'];
    const candidateSections = [...sections.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.label.localeCompare(b.label));

    // The moves: for every card, every other column.
    const allColumns: Array<ReleaseColumn | typeof CANDIDATES_COLUMN> = [CANDIDATES_COLUMN, ...columns];
    const withTargets = (card: BoardCard, from: string, fromColumn?: ReleaseColumn): void => {
        card.targets = {};
        const asks: string[] = [];
        for (const to of allColumns) {
            const id = to === CANDIDATES_COLUMN ? CANDIDATES_COLUMN : to.id;
            if (id === from) { continue; }
            const m = allowedMove(card, from, to, fromColumn);
            card.targets[id] = m.ok ? null : m.reason ?? 'refused';
            if (m.ok && m.asks) { asks.push(id); }
        }
        if (asks.length) { card.asks = asks; }
    };
    for (const s of candidateSections) { for (const card of s.cards) { withTargets(card, CANDIDATES_COLUMN); } }
    for (const col of columns) {
        for (const card of col.cards) {
            withTargets(card, col.id, col);
            // A proposal of a planned release lives with its candidate: only its own column confirms it, back withdraws it.
            if (card.proposal && card.prmStatus === 'proposed' && !card.ci) {
                for (const id of Object.keys(card.targets)) { if (id !== CANDIDATES_COLUMN) { card.targets[id] = 'a proposal is confirmed in its column, or withdrawn'; } }
            }
        }
    }
    return {
        quest: input.quest, product: input.product, products: input.products, showProductPicker: input.products.length > 1,
        candidates: { id: CANDIDATES_COLUMN, sections: candidateSections },
        columns,
        tools: { startRelease: input.tools?.startRelease === true, syncSpecTodos: input.tools?.syncSpecTodos === true },
    };
}

function stageLabel(holder: string, candidates: readonly BoardCandidate[]): string {
    const group = candidates.find((c) => c.record === holder);
    return group?.title ?? holder.slice(holder.indexOf('/') + 1);
}
