/**
 * The @TOM RELEASE side bar's views below RELEASES (release_cycles 10_rcy6): RELEASE, CHANGE SET, DEPENDENCIES and
 * RELEASE TODOS, each showing the window's selected release in a compact form of the RELEASE EXPLORER's sections
 * (utils/releaseExplorerModel.ts `buildExplorerPage`) and of the RELEASE TODOS tree (utils/releaseTodosTree.ts).
 *
 * - **No release selected:** "No release selected" and the releases in work of the selected product (else of every
 *   product of the workspace) to pick one; a workspace without products says so.
 * - **A release not on this machine** or with an unreadable `PRM`: the header shows what the model marks (the
 *   error light, the reader's message, the missing repository); CHANGE SET and DEPENDENCIES say why they have no rows.
 *
 * Pure (vscode-free): the handler (handlers/releaseSidebarViews-handler.ts) gathers the input, media/releaseSidebar/
 * draws it. Tested in `__tests__/releaseSidebarModel.test.ts`.
 */

import { buildExplorerPage, TRACE_COLUMNS, type ExplorerInput, type ExplorerPage, type TraceMark } from './releaseExplorerModel';
import type { ReleaseTodosNode, ReleaseTodosTree } from './releaseTodosTree';
import type { ProductView, ReleaseLight, ReleaseModel, ReleaseViewAnswer } from './releaseView';
import { RELEASE_LIGHT_ICON } from './releasesTreeModel';

export type ReleaseSidebarMode = 'release' | 'changeSet' | 'dependencies' | 'todos';

/** The four views' ids, in the container's order below RELEASES. */
export const RELEASE_SIDEBAR_VIEW_IDS: Readonly<Record<ReleaseSidebarMode, string>> = {
    release: 'tomAi.release',
    changeSet: 'tomAi.releaseChangeSet',
    dependencies: 'tomAi.releaseDependencies',
    todos: 'tomAi.releaseTodosView',
};

/** The window's selection as the views read it (services/windowSelection.ts). */
export interface SidebarSelection {
    product?: { ref: string; product: string; quest: string };
    release?: { ref: string; product: string; quest: string; version: string };
}

export interface SidebarInput {
    /** The release view; undefined when the window has no Tom root or no `_ai`. */
    answer?: ReleaseViewAnswer;
    selection: SidebarSelection;
    /** The tom_specs process's phases and steps (the step bar). */
    phases?: Array<{ id: string; steps: string[] }>;
    gateReports?: Record<string, string>;
    windowQuest: string;
    /** The selected release's todo tree (RELEASE TODOS), or why there is none. */
    todos?: ReleaseTodosTree | { error: string };
}

/** A release to pick when none is selected. */
export interface SidebarPick { ref: string; quest: string; light: ReleaseLight; lightLabel: string; position?: string }

export interface SidebarEmpty {
    kind: 'noRoot' | 'noProducts' | 'noRelease' | 'missing';
    text: string;
    picks: SidebarPick[];
}

export interface SidebarChangeItem {
    id: string;
    title: string;
    category: string;
    status: string;
    trace: Record<(typeof TRACE_COLUMNS)[number], TraceMark>;
    traceAt?: string;
}

export interface SidebarProvider {
    id: string;
    name: string;
    /** `<product>@<quest>` when the provider names its quest, else its name. */
    ref: string;
    kind: string;
    changes: Array<{ id: string; title: string; status: string; state: string; byContract: string; byImplementation: string; providerRelease: string; atRisk: boolean }>;
}

/** A group (or a todo directly under a phase, counted) in RELEASE TODOS. */
export interface SidebarTodoGroup { key: string; id: string; title: string; status: string; light?: string; otherQuest?: string; todos: number; done: number }

export interface SidebarTodoPhase {
    key: string;
    id: string;
    title: string;
    releasePhase?: string;
    status: string;
    light?: string;
    hold?: string;
    groups: SidebarTodoGroup[];
    /** The todos of the phase, its groups' included: how many, how many done. */
    todos: number;
    done: number;
}

export interface SidebarRelease {
    ref: string;
    quest: string;
    header: ExplorerPage['header'];
    gates: { passed: string[]; pending: string[] };
    hasReleaseTodo: boolean;
    /** CHANGE SET's rows; absent with `unavailable` when the `PRM` is not read. */
    changeSet?: SidebarChangeItem[];
    dependencies?: { providers: SidebarProvider[]; findings: Array<{ check: string; at: string; count: number }> };
    /** Why CHANGE SET and DEPENDENCIES have no rows (not on this machine, an unreadable `PRM`). */
    unavailable?: string;
    todos?: { root: { key: string; title: string; status: string }; phases: SidebarTodoPhase[]; missingPhases: string[] } | { error: string };
}

export interface SidebarState {
    mode: ReleaseSidebarMode;
    empty?: SidebarEmpty;
    release?: SidebarRelease;
}

const lightOf = (r: ReleaseModel): Pick<SidebarPick, 'light' | 'lightLabel'> => ({ light: r.light, lightLabel: RELEASE_LIGHT_ICON[r.light].label });
const positionOf = (r: ReleaseModel): string | undefined => {
    const p = r.releaseTodo?.process;
    return p ? (p.completed ? 'completed' : `${p.phase} › ${p.step}`) : undefined;
};

/** The releases in work to pick from: of the selected product, else of every product. */
function picks(answer: ReleaseViewAnswer, selection: SidebarSelection): SidebarPick[] {
    const products = selection.product ? answer.products.filter((p) => p.product === selection.product!.product && p.quest === selection.product!.quest) : answer.products;
    return products.flatMap((p) => p.inWork.map((r) => {
        const position = positionOf(r);
        return { ref: r.ref, quest: p.quest, ...lightOf(r), ...(position ? { position } : {}) };
    }));
}

/** Why the `PRM` parts are missing, in the model's words. */
function unavailableOf(r: ReleaseModel, product: ProductView): string | undefined {
    if (r.prm) { return undefined; }
    if (r.marks.includes('notOnThisMachine')) { return `Not on this machine: ${product.repository ?? 'its repository'} is not cloned here.`; }
    if (r.prmError) { return `The release document (PRM) cannot be read: ${r.prmError.message}`; }
    return 'The release document (PRM) is not read.';
}

/** The compact RELEASE TODOS tree: release phase todos with their groups, todos counted, not listed. */
export function compactTodos(tree: ReleaseTodosTree): NonNullable<Extract<SidebarRelease['todos'], { phases: unknown }>> {
    const count = (n: ReleaseTodosNode): { todos: number; done: number } => n.children.reduce((acc, c) => {
        if (c.kind === 'todo') { return { todos: acc.todos + 1, done: acc.done + (c.done ? 1 : 0) }; }
        const sub = count(c);
        return { todos: acc.todos + sub.todos, done: acc.done + sub.done };
    }, { todos: 0, done: 0 });
    const phases = tree.root.children.map((ph): SidebarTodoPhase => {
        const groups = ph.children.filter((c) => c.kind === 'group').map((g): SidebarTodoGroup => ({
            key: g.key, id: g.id, title: g.title, status: g.status,
            ...(g.badge?.light ? { light: g.badge.light } : {}), ...(g.otherQuest ? { otherQuest: g.otherQuest } : {}),
            ...count(g),
        }));
        return {
            key: ph.key, id: ph.id, title: ph.title, ...(ph.releasePhase ? { releasePhase: ph.releasePhase } : {}), status: ph.status,
            ...(ph.badge?.light ? { light: ph.badge.light } : {}), ...(ph.hold ? { hold: ph.hold } : {}),
            groups, ...count(ph),
        };
    });
    return { root: { key: tree.root.key, title: tree.root.title, status: tree.root.status }, phases, missingPhases: tree.missingPhases };
}

/** A provider as `<product>@<quest>` (its name and the quest its PRM entry names), else its name. */
function providerRef(r: ReleaseModel, id: string, name: string): string {
    const entry = r.prm?.providers.find((p) => String(p.id ?? '') === id);
    const quest = typeof entry?.quest === 'string' && entry.quest ? entry.quest : '';
    return quest && !name.includes('@') ? `${name}@${quest}` : name;
}

/** The selected release in the answer, with its product. */
function findSelected(answer: ReleaseViewAnswer, sel: NonNullable<SidebarSelection['release']>): { release: ReleaseModel; product: ProductView } | undefined {
    for (const product of answer.products) {
        if (product.product !== sel.product || product.quest !== sel.quest) { continue; }
        const release = [...product.inWork, ...product.planned, ...product.released].find((r) => r.ref === sel.ref);
        if (release) { return { release, product }; }
    }
    return undefined;
}

/** The state of view `mode` for `input`. */
export function buildSidebarState(mode: ReleaseSidebarMode, input: SidebarInput): SidebarState {
    const answer = input.answer;
    if (!answer) { return { mode, empty: { kind: 'noRoot', text: 'This window has no Tom root or no _ai: there are no releases to show.', picks: [] } }; }
    const sel = input.selection.release;
    if (!sel) {
        if (!answer.products.length) { return { mode, empty: { kind: 'noProducts', text: 'No products: no quest of this workspace records one.', picks: [] } }; }
        const list = picks(answer, input.selection);
        const of = input.selection.product ? ` of ${input.selection.product.ref}` : '';
        return { mode, empty: { kind: 'noRelease', text: list.length ? `No release selected. Pick a release in work${of}:` : `No release selected, and no release${of} is in work.`, picks: list } };
    }
    const found = findSelected(answer, sel);
    if (!found) { return { mode, empty: { kind: 'missing', text: `The selected release ${sel.ref} (quest ${sel.quest}) is not in the release view.`, picks: picks(answer, input.selection) } }; }
    const { release: r, product } = found;
    const explorerInput: ExplorerInput = {
        release: r, product, ...(input.phases ? { phases: input.phases } : {}), ...(input.gateReports ? { gateReports: input.gateReports } : {}),
        roundReports: [], releaseReports: [], holds: [], windowQuest: input.windowQuest,
    };
    const page = buildExplorerPage(explorerInput);
    const gateSteps = page.header.steps.filter((st) => st.gate);
    const out: SidebarRelease = {
        ref: r.ref, quest: r.quest, header: page.header,
        gates: {
            passed: gateSteps.filter((st) => st.state === 'passed').map((st) => `${st.phase} › ${st.step}`),
            pending: gateSteps.filter((st) => st.state !== 'passed').map((st) => `${st.phase} › ${st.step}`),
        },
        hasReleaseTodo: !!r.releaseTodo,
    };
    const unavailable = unavailableOf(r, product);
    if (unavailable) { out.unavailable = unavailable; }
    if (page.changeSet) {
        out.changeSet = page.changeSet.map((c) => ({ id: c.id, title: c.title, category: c.category, status: c.status, trace: c.trace, ...(c.traceAt ? { traceAt: c.traceAt } : {}) }));
    }
    if (page.dependencies) {
        out.dependencies = {
            providers: page.dependencies.providers.map((pv) => ({
                id: pv.id, name: pv.name, ref: providerRef(r, pv.id, pv.name), kind: pv.kind,
                changes: pv.changes.map((c) => ({ id: c.id, title: c.title, status: c.status, state: c.state, byContract: c.byContract, byImplementation: c.byImplementation, providerRelease: c.providerRelease, atRisk: c.atRisk })),
            })),
            findings: page.dependencies.findings.map((f) => ({ check: f.check, at: f.at, count: f.findings.length })),
        };
    }
    if (input.todos) { out.todos = 'error' in input.todos ? { error: input.todos.error } : compactTodos(input.todos); }
    return { mode, release: out };
}
