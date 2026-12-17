/**
 * The rows of the RELEASES tree (`tomAi.releases`, @TOM RELEASE; release_cycles 10_rcy3), from a release view
 * (utils/releaseView.ts `buildReleaseView`, read with `releasedLimit: 'all'`): **quest → product → in work, planned,
 * released**.
 *
 * - A release row: `1.1.0 · minor · short path · Phase 3 › review` (the position from its release todo's `tom_specs`
 *   entry), the light as its icon, badges in the description (owed replays and take-ins, at risk), and the marked
 *   states (*window closed*, *not on this machine* with the repository).
 * - *released* shows the newest {@link RELEASED_SHOWN}; a *show all* row lists the rest.
 * - A product in the old layout has one row *not migrated* (action Migrate); a workspace without products one row
 *   "no products"; a quest with a release todo of a product no record lists is listed with *product unknown*.
 *
 * Pure (no vscode); handlers/releasesTree-handler.ts turns the rows into tree items. Each row has a stable `id` and
 * {@link releaseTreeParent} answers its parent, so a selection made elsewhere can be revealed.
 */

import type { ProductView, ReleaseLight, ReleaseModel, ReleaseViewAnswer } from './releaseView';

/** How many released releases a product shows before *show all*. */
export const RELEASED_SHOWN = 3;

export type ReleaseGroup = 'inWork' | 'planned' | 'released';

export const RELEASE_GROUP_LABEL: Readonly<Record<ReleaseGroup, string>> = { inWork: 'in work', planned: 'planned', released: 'released' };

/** The `contextValue` of each row kind (the menus of package.json name them). */
export const RELEASE_TREE_CONTEXT = {
    quest: 'tomRelease.quest',
    product: 'tomRelease.product',
    group: 'tomRelease.group',
    release: 'tomRelease.release',
    /** A release whose folder is not on this machine: no PRM, no folder to open. */
    releaseRemote: 'tomRelease.releaseRemote',
    showAll: 'tomRelease.showAll',
    notMigrated: 'tomRelease.notMigrated',
    empty: 'tomRelease.empty',
} as const;

/** The theme icon and colour of each light. */
export const RELEASE_LIGHT_ICON: Readonly<Record<ReleaseLight, { icon: string; color?: string; label: string }>> = {
    needsYou: { icon: 'bell-dot', color: 'charts.orange', label: 'needs you' },
    error: { icon: 'error', color: 'errorForeground', label: 'error' },
    running: { icon: 'sync', color: 'charts.green', label: 'running' },
    waiting: { icon: 'watch', color: 'charts.yellow', label: 'waiting' },
    idle: { icon: 'circle-outline', label: 'idle' },
};

interface RowBase {
    id: string;
    label: string;
    description?: string;
    tooltip?: string;
    contextValue: string;
    /** A theme icon id and colour. */
    icon?: { id: string; color?: string };
    /** Whether the row has children. */
    expandable: boolean;
}

export type ReleaseTreeRow =
    | (RowBase & { kind: 'quest'; quest: string })
    | (RowBase & { kind: 'product'; quest: string; product: string; productRef: string })
    | (RowBase & { kind: 'group'; quest: string; productRef: string; group: ReleaseGroup })
    | (RowBase & { kind: 'release'; quest: string; productRef: string; group: ReleaseGroup; release: ReleaseModel })
    | (RowBase & { kind: 'showAll'; quest: string; productRef: string; hidden: number })
    | (RowBase & { kind: 'notMigrated'; quest: string; productRef: string; product: string })
    | (RowBase & { kind: 'empty' });

/** What the tree remembers between refreshes: the products whose released releases are all shown. */
export interface ReleaseTreeState {
    showAll: ReadonlySet<string>;
}

export const questRowId = (quest: string): string => `quest:${quest}`;
export const productRowId = (productRef: string): string => `product:${productRef}`;
export const groupRowId = (productRef: string, group: ReleaseGroup): string => `group:${productRef}:${group}`;
export const releaseRowId = (productRef: string, version: string): string => `release:${productRef}:${version}`;

/** `phase3` as `Phase 3`; another id as it is. */
function phaseText(phase: string): string {
    const m = /^phase(\d+)(?:-(\d+))?$/i.exec(phase);
    return m ? `Phase ${m[1]}${m[2] ? `.${m[2]}` : ''}` : phase;
}

/** `full` / `short` as `full path` / `short path`; another path as it is. */
const pathText = (p: string): string => (p === 'full' || p === 'short' ? `${p} path` : p);

/** A release row's label: version, kind, path and position, each when known. */
export function releaseLabel(r: ReleaseModel): string {
    const rel = r.prm?.release ?? {};
    const str = (v: unknown): string => (typeof v === 'string' ? v : '');
    const p = r.releaseTodo?.process;
    const parts = [r.version, str(rel.kind), str(rel.releasePath) ? pathText(str(rel.releasePath)) : '',
        p && r.status === 'inWork' ? (p.completed ? 'completed' : `${phaseText(p.phase)} › ${p.step}`) : ''];
    return parts.filter(Boolean).join(' · ');
}

/** The badges and marks of a release row's description. */
export function releaseDescription(r: ReleaseModel, repository?: string): string {
    const parts: string[] = [];
    const owed = r.prm?.owedReplays.length ?? 0;
    if (owed) { parts.push(`$(history) owes ${owed} replay${owed === 1 ? '' : 's'}`); }
    if (r.atRisk) { parts.push(`$(warning) at risk`); }
    if (r.marks.includes('notOnThisMachine')) { parts.push(`not on this machine${repository ? ` (${repository})` : ''}`); }
    if (r.marks.includes('noReleaseTodo')) { parts.push('no release todo'); }
    if (r.marks.includes('noProcess')) { parts.push('no process'); }
    if (r.status === 'released' && r.prmStatus === 'withdrawn') { parts.push('withdrawn'); }
    return parts.join(' · ');
}

function releaseRow(p: ProductView, group: ReleaseGroup, r: ReleaseModel): ReleaseTreeRow {
    const light = RELEASE_LIGHT_ICON[r.light];
    const remote = r.marks.includes('notOnThisMachine') || !r.folder;
    return {
        kind: 'release', id: releaseRowId(p.ref, r.version), quest: p.quest, productRef: p.ref, group, release: r,
        label: releaseLabel(r), description: releaseDescription(r, p.repository) || undefined,
        tooltip: [`${r.ref} (${p.quest}) — ${light.label}`, ...r.reasons, ...r.atRiskReasons.map((x) => `at risk: ${x}`)].join('\n'),
        contextValue: remote ? RELEASE_TREE_CONTEXT.releaseRemote : RELEASE_TREE_CONTEXT.release,
        icon: { id: light.icon, ...(light.color ? { color: light.color } : {}) },
        expandable: false,
    };
}

/** The children of `parent` (the roots when undefined). */
export function releaseTreeChildren(answer: ReleaseViewAnswer, parent: ReleaseTreeRow | undefined, state: ReleaseTreeState): ReleaseTreeRow[] {
    if (!parent) {
        const quests = [...new Set([...answer.products.map((p) => p.quest), ...answer.unknownProducts.map((u) => u.quest)])].sort();
        if (!quests.length) { return [{ kind: 'empty', id: 'empty', label: 'no products', contextValue: RELEASE_TREE_CONTEXT.empty, expandable: false }]; }
        return quests.map((quest) => {
            const products = answer.products.filter((p) => p.quest === quest);
            const closed = products.length > 0 && products.every((p) => p.marks.includes('windowClosed'));
            const unknown = answer.unknownProducts.find((u) => u.quest === quest);
            const description = [closed ? 'window closed' : '', unknown ? 'product unknown' : ''].filter(Boolean).join(' · ');
            return {
                kind: 'quest', id: questRowId(quest), quest, label: quest, ...(description ? { description } : {}),
                ...(unknown ? { tooltip: `Release todos of a product no record lists: ${unknown.releaseTodos.map((t) => `${t.id} (${t.release})`).join(', ')}` } : {}),
                contextValue: RELEASE_TREE_CONTEXT.quest, icon: { id: 'project' }, expandable: products.length > 0,
            };
        });
    }
    if (parent.kind === 'quest') {
        return answer.products.filter((p) => p.quest === parent.quest).map((p): ReleaseTreeRow => {
            const marks = [p.marks.includes('notOnThisMachine') ? `not on this machine${p.repository ? ` (${p.repository})` : ''}` : '', p.marks.includes('notMigrated') ? 'not migrated' : ''].filter(Boolean);
            return {
                kind: 'product', id: productRowId(p.ref), quest: p.quest, product: p.product, productRef: p.ref, label: p.name || p.product,
                description: [p.product, ...marks].join(' · '), tooltip: `${p.ref}${p.folder ? ` — ${p.folder}` : ''}${p.projects.length ? `\nprojects: ${p.projects.join(', ')}` : ''}`,
                contextValue: RELEASE_TREE_CONTEXT.product, icon: { id: 'package' }, expandable: true,
            };
        });
    }
    if (parent.kind === 'product') {
        const p = answer.products.find((x) => x.ref === parent.productRef);
        if (!p) { return []; }
        if (p.marks.includes('notMigrated')) {
            return [{
                kind: 'notMigrated', id: `notMigrated:${p.ref}`, quest: p.quest, productRef: p.ref, product: p.product, label: 'not migrated',
                description: 'today\'s layout: documents/, no releases/', tooltip: 'Migrate moves the spec root into releases/1.0.0/ (tomAi_migrateSpecRoot).',
                contextValue: RELEASE_TREE_CONTEXT.notMigrated, icon: { id: 'warning', color: 'charts.yellow' }, expandable: false,
            }];
        }
        return (['inWork', 'planned', 'released'] as const).map((group) => {
            const count = group === 'released' ? p.releasedTotal : p[group].length;
            return {
                kind: 'group', id: groupRowId(p.ref, group), quest: p.quest, productRef: p.ref, group, label: RELEASE_GROUP_LABEL[group],
                description: String(count), contextValue: RELEASE_TREE_CONTEXT.group, expandable: count > 0,
            };
        });
    }
    if (parent.kind === 'group') {
        const p = answer.products.find((x) => x.ref === parent.productRef);
        if (!p) { return []; }
        const list = p[parent.group];
        if (parent.group !== 'released' || state.showAll.has(p.ref) || list.length <= RELEASED_SHOWN) {
            return list.map((r) => releaseRow(p, parent.group, r));
        }
        const hidden = list.length - RELEASED_SHOWN;
        return [
            ...list.slice(0, RELEASED_SHOWN).map((r) => releaseRow(p, parent.group, r)),
            { kind: 'showAll', id: `showAll:${p.ref}`, quest: p.quest, productRef: p.ref, hidden, label: 'show all', description: `${hidden} more`, contextValue: RELEASE_TREE_CONTEXT.showAll, icon: { id: 'ellipsis' }, expandable: false },
        ];
    }
    return [];
}

/** The parent row of `row` (for reveal); undefined for a root. */
export function releaseTreeParent(answer: ReleaseViewAnswer, row: ReleaseTreeRow, state: ReleaseTreeState): ReleaseTreeRow | undefined {
    if (row.kind === 'quest' || row.kind === 'empty') { return undefined; }
    const byId = (rows: ReleaseTreeRow[], id: string): ReleaseTreeRow | undefined => rows.find((r) => r.id === id);
    const quest = byId(releaseTreeChildren(answer, undefined, state), questRowId(row.quest));
    if (row.kind === 'product' || !quest) { return quest; }
    const product = byId(releaseTreeChildren(answer, quest, state), productRowId(row.productRef));
    if (row.kind === 'group' || row.kind === 'notMigrated' || !product) { return product; }
    const group = row.kind === 'release' ? row.group : 'released';
    return byId(releaseTreeChildren(answer, product, state), groupRowId(row.productRef, group));
}

/**
 * The row a window selection is revealed at: the selected release's row (its *released* group shown whole when it is
 * beyond the first {@link RELEASED_SHOWN}), else the product's; undefined when neither is in the tree. Answers the
 * row and the products whose released releases must be shown whole for it.
 */
export function releaseTreeRowOf(answer: ReleaseViewAnswer, selection: { product?: { product: string; quest: string }; release?: { version: string } }, state: ReleaseTreeState): { row: ReleaseTreeRow; showAll?: string } | undefined {
    const sp = selection.product;
    if (!sp) { return undefined; }
    const ref = `${sp.product}@${sp.quest}`;
    const p = answer.products.find((x) => x.ref === ref);
    if (!p) { return undefined; }
    const productRow = releaseTreeChildren(answer, { kind: 'quest', id: questRowId(p.quest), quest: p.quest, label: p.quest, contextValue: RELEASE_TREE_CONTEXT.quest, expandable: true }, state)
        .find((r) => r.id === productRowId(ref))!;
    const version = selection.release?.version;
    if (!version) { return { row: productRow }; }
    for (const group of ['inWork', 'planned', 'released'] as const) {
        const i = p[group].findIndex((r) => r.version === version);
        if (i < 0) { continue; }
        const needAll = group === 'released' && i >= RELEASED_SHOWN && !state.showAll.has(ref);
        return { row: releaseRow(p, group, p[group][i]), ...(needAll ? { showAll: ref } : {}) };
    }
    return { row: productRow };
}
