/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The todo panel and release planning (release_cycles 08a_rcy5): what the panel's release menu offers on a row and
 * does, and which rows its default filter hides. vscode-free; the panel (handlers/questTodoPanel-handler.ts) asks the
 * questions and calls these.
 *
 * - **{@link candidateHiddenIds}:** the todos of a quest the default filter hides — its candidates and change-set
 *   groups and every member of them in the quest (stage groups, the deferred group, pointers, own todos added as
 *   candidates); the candidates file's todos are hidden by their file.
 * - **{@link releaseMenuFor}:** the entries a row gets — *Add to candidates* (an own todo that is neither a candidate
 *   nor a change item), *Propose to product…* (the same: an own todo that is no candidate and no change item), *Show in release planning* (a
 *   candidate or a change item, with the product and the card to select).
 * - **{@link addTodoToCandidates}:** a todo with `product` into that product's candidates group; one without gets the
 *   chosen product written first (as Move to product… writes it), undone when the add is refused.
 * - **{@link proposeTodoToProduct}:** the todo proposed to another quest's product as a pointer (the record stays here
 *   and carries the provider's candidate flow).
 *
 * Tested in `__tests__/todoReleaseMenu.test.ts`.
 */

import { addOwnTodo, candidateMemberships, membershipOf, type AddCandidateResult } from './releaseCandidates';
import { proposeChangeItem, type PlanningPorts } from './releasePlanning';
import type { NeededBy } from './releaseCandidates';
import type { TodoResolver } from '../utils/todoResolver';

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const CANDIDATE_KINDS = new Set(['candidates', 'change_set']);
const RELEASE_KINDS = new Set(['release', 'release_phase', 'candidates', 'change_set']);

/** The candidates file of a quest, by its name (and its `-archived` / `-deleted` siblings). */
export function isCandidatesFile(fileName: string): boolean {
    return /^candidates(-archived|-deleted)?\./.test(fileName.slice(fileName.lastIndexOf('/') + 1));
}

/** The ids of the quest's todos the default filter hides (see the module comment). */
export function candidateHiddenIds(resolver: TodoResolver, quest: string): Set<string> {
    const hidden = new Set<string>();
    const live = resolver.liveEntries(quest);
    const byId = new Map(live.map((t) => [String(t.entry.id), t]));
    const stack = live.filter((t) => CANDIDATE_KINDS.has(String(t.entry.group_kind ?? '')));
    for (const g of stack) { hidden.add(String(g.entry.id)); }
    while (stack.length) {
        const g = stack.pop()!;
        for (const m of list(g.entry.comprised_of)) {
            if (m.includes('/') && !m.startsWith(`${quest}/`)) { continue; }
            const id = m.includes('/') ? m.slice(quest.length + 1) : m;
            if (hidden.has(id)) { continue; }
            hidden.add(id);
            const t = byId.get(id);
            if (t && (t.entry.status === 'group' || list(t.entry.comprised_of).length)) { stack.push(t); }
        }
    }
    return hidden;
}

export interface ReleaseMenu {
    addToCandidates: boolean;
    propose: boolean;
    /** Show in release planning: the product (`<product>@<quest>`) and the card (`<quest>/<id>`, the member). */
    showInPlanning?: { product: string; candidate: string };
    /** The todo's own product, when it has one. */
    product?: string;
    /** Why a row has none of the entries. */
    none?: string;
}

/** The release menu of the todo `quest`/`id` (see the module comment); `questProducts` the quest's product ids. */
export function releaseMenuFor(ports: PlanningPorts, quest: string, id: string, questProducts: readonly string[]): ReleaseMenu {
    const c = ports.candidates;
    if (!questProducts.length) { return { addToCandidates: false, propose: false, none: `quest ${quest} has no products` }; }
    const r = c.resolver();
    const entry = r.find(quest, id);
    if (!entry || entry.sibling !== 'live') { return { addToCandidates: false, propose: false, none: `${quest}/${id} is no live todo` }; }
    const e = entry.entry;
    const held = membershipOf(candidateMemberships(r, c.quests()), r, quest, id);
    const changeItem = str(e.change_item);
    const product = str(e.product);
    let showInPlanning: ReleaseMenu['showInPlanning'];
    if (held) {
        showInPlanning = { product: `${held.product}@${held.candidates.quest}`, candidate: held.entryRef };
    } else if (changeItem) {
        const p = changeItem.split('@')[0];
        const providerQuest = c.quests().find((q) => c.productsOf(q).includes(p)) ?? quest;
        showInPlanning = { product: `${p}@${providerQuest}`, candidate: `${quest}/${id}` };
    }
    const own = typeof e.ref !== 'string' && !RELEASE_KINDS.has(String(e.group_kind ?? ''));
    return {
        addToCandidates: own && !held && !changeItem,
        propose: own && !changeItem && !held,
        ...(showInPlanning ? { showInPlanning } : {}),
        ...(product ? { product } : {}),
    };
}

/**
 * Add an own todo to a product's candidates group as your own action: its own product's, else `product` (written on
 * the todo first through `writeProduct`, and removed again when the add is refused).
 */
export async function addTodoToCandidates(
    ports: PlanningPorts,
    input: { quest: string; id: string; product?: string; category?: string },
    writeProduct: (quest: string, id: string, product: string) => Promise<{ ok: boolean; error?: string }>,
): Promise<AddCandidateResult> {
    const entry = ports.candidates.resolver().find(input.quest, input.id);
    if (!entry) { return { ok: false, code: 'unknownTodo', error: `Quest ${input.quest} has no todo "${input.id}".` }; }
    const own = str(entry.entry.product);
    const product = own ?? str(input.product);
    if (!product) { return { ok: false, code: 'noProduct', error: `${input.quest}/${input.id} has no product: choose the product whose candidates it joins.` }; }
    if (!own) {
        const written = await writeProduct(input.quest, input.id, product);
        if (!written.ok) { return { ok: false, code: 'productNotWritten', error: written.error ?? `the product ${product} could not be written on ${input.id}` }; }
    }
    const added = addOwnTodo(ports.candidates, { product: `${product}@${input.quest}`, todo: input.id, ...(input.category ? { category: input.category } : {}), by: 'user' });
    if (!added.ok && !own) { await writeProduct(input.quest, input.id, ''); }
    return added;
}

/** Propose an own todo to another quest's product (`<product>@<quest>`) as your own action. */
export function proposeTodoToProduct(
    ports: PlanningPorts,
    input: { quest: string; id: string; product: string; reason: string; category?: string; neededBy?: NeededBy },
): AddCandidateResult {
    const target = input.product.split('@')[1];
    if (!target) { return { ok: false, code: 'unknownProduct', error: `"${input.product}" is no <product>@<quest>.` }; }
    if (target === input.quest) { return { ok: false, code: 'ownQuest', error: `${input.product} is a product of this quest: use Add to candidates.` }; }
    return proposeChangeItem(ports, {
        product: input.product, todo: `${input.quest}/${input.id}`, reason: input.reason,
        ...(input.category ? { category: input.category } : {}), ...(input.neededBy ? { neededBy: input.neededBy } : {}),
    }, { actor: 'user', quest: input.quest });
}
