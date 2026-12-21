/**
 * The WORKSPACE RELEASE MAP's data (release_cycles 10_rcy8): the cross-quest picture of the releases in work, from the
 * release view (utils/releaseView.ts `buildReleaseView`), with no owner in the middle. It answers the page
 * (handlers/releaseMap-handler.ts) and the read tool `tomAi_getReleaseMap`.
 *
 * - **Nodes:** every release in work of every product (planned ones too with `includePlanned`), with its quest, product,
 *   light and planned release date; a release or quest an edge names that is not among them is an `external` node
 *   (a release of another state or filtered out) or a `quest` node (a provider quest with no release planned yet, a
 *   partner quest).
 * - **Edges** (each with the entry it comes from, for the page's clicks):
 *   - `dependency` — a dependency change of the owning release's `PRM`, to the provider's release (`providerRelease`), else
 *     to the provider's quest;
 *   - `syncPoint` — a synchronization point, to the partner's release;
 *   - `partner` — the release todo's members in another quest (reference todos placed there), to that quest;
 *   - `owed` — a take-in or replay the release owes, from the giving release of the other line.
 * - **State** of an edge: `refused` (a dependency change cancelled or its negotiation refused), `agreed` (completed,
 *   agreed, available, decided; a partner's todos all done), `atRisk` (a deadline conflict, or the release's risk names
 *   it), else `open`.
 * - **A deadline conflict:** an open dependency whose provider release is planned (its `plannedAvailability`, else the provider
 *   release's planned date) after the needed-by date (its `due`, else the owning release's planned date).
 * - **Cycles** of the dependency order and the edges broken to lay them out (utils/releaseMapLayout.ts).
 *
 * `quest` narrows the owning releases to one quest (the edges still reach out). Pure (vscode-free). Tested in
 * `__tests__/releaseMap.test.ts`.
 */

import type { ReleaseLight, ReleaseModel, ReleaseViewAnswer } from './releaseView';
import { RELEASE_LIGHT_ICON } from './releasesTreeModel';
import { layoutReleaseMap, type LayoutEdge } from './releaseMapLayout';

export type MapNodeKind = 'release' | 'external' | 'quest';
export type MapEdgeKind = 'dependency' | 'syncPoint' | 'partner' | 'owed';
export type MapEdgeState = 'agreed' | 'open' | 'atRisk' | 'refused';

export interface MapNode {
    id: string;
    kind: MapNodeKind;
    label: string;
    quest: string;
    product?: string;
    version?: string;
    /** A release's state in the view (inWork, planned, released); absent for a release the view does not hold. */
    status?: string;
    light?: ReleaseLight;
    lightLabel?: string;
    position?: string;
    plannedRelease?: string;
    column: number;
    row: number;
}

export interface MapEdge {
    id: string;
    kind: MapEdgeKind;
    from: string;
    to: string;
    state: MapEdgeState;
    label: string;
    /** The entry it comes from: its release, its quest, the entry's id (a dependency change, a synchronization point, an owed replay) or the member todo. */
    source: { release: string; quest: string; entry?: string; todo?: string; prm?: string };
    neededBy?: string;
    available?: string;
    deadlineConflict?: boolean;
    /** It lies on a cycle. */
    cycle?: boolean;
    /** Broken to lay the cycle out. */
    broken?: boolean;
}

export interface ReleaseMap {
    nodes: MapNode[];
    edges: MapEdge[];
    cycles: string[][];
    deadlineConflicts: Array<{ edge: string; release: string; provider: string; neededBy: string; available: string }>;
    /** The quests and products of the owning releases (the page's filters). */
    quests: string[];
    products: string[];
    columns: number;
}

export interface ReleaseMapOptions {
    /** Only the releases of this quest own edges. */
    quest?: string;
    includePlanned?: boolean;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));
const DONE = new Set(['completed', 'cancelled']);

function positionOf(r: ReleaseModel): string | undefined {
    const p = r.releaseTodo?.process;
    return p ? (p.completed ? 'completed' : `${p.phase} › ${p.step}`) : undefined;
}

function prmOf(r: ReleaseModel): string | undefined {
    return r.folder ? `${r.folder}/${r.product}.prm.tomspecs.md` : undefined;
}

/** The map of `view` (see the module comment). */
export function buildReleaseMap(view: ReleaseViewAnswer, opts: ReleaseMapOptions = {}): ReleaseMap {
    const all = view.products.flatMap((p) => [...p.inWork, ...p.planned, ...p.released]);
    const byRef = new Map(all.map((r) => [r.ref, r]));
    const owners = view.products.flatMap((p) => [...p.inWork, ...(opts.includePlanned ? p.planned : [])]).filter((r) => !opts.quest || r.quest === opts.quest);
    const nodes = new Map<string, Omit<MapNode, 'column' | 'row'>>();
    const releaseNode = (r: ReleaseModel, kind: MapNodeKind): void => {
        if (nodes.has(r.ref) && nodes.get(r.ref)!.kind === 'release') { return; }
        const planned = str(r.prm?.release.plannedRelease);
        const position = positionOf(r);
        nodes.set(r.ref, {
            id: r.ref, kind, label: r.ref, quest: r.quest, product: r.product, version: r.version, status: r.status,
            light: r.light, lightLabel: RELEASE_LIGHT_ICON[r.light].label, ...(position ? { position } : {}), ...(planned ? { plannedRelease: planned } : {}),
        });
    };
    for (const r of owners) { releaseNode(r, 'release'); }
    /** The node of a release ref an edge names: the view's release (external when not an owner), else a bare node. */
    const target = (ref: string, quest: string): string => {
        const known = byRef.get(ref);
        if (known) { releaseNode(known, nodes.get(ref)?.kind === 'release' ? 'release' : 'external'); return ref; }
        if (!nodes.has(ref)) {
            const at = ref.indexOf('@');
            nodes.set(ref, { id: ref, kind: 'external', label: ref, quest, ...(at > 0 ? { product: ref.slice(0, at), version: ref.slice(at + 1) } : {}) });
        }
        return ref;
    };
    const questNode = (quest: string): string => {
        const id = `quest:${quest}`;
        if (!nodes.has(id)) { nodes.set(id, { id, kind: 'quest', label: `quest ${quest}`, quest }); }
        return id;
    };

    const edges: MapEdge[] = [];
    const conflicts: ReleaseMap['deadlineConflicts'] = [];
    for (const r of owners) {
        const prm = r.prm;
        const risky = r.atRiskReasons.join('\n');
        if (prm) {
            const providers = new Map(prm.providers.map((p) => [str(p.id), p]));
            for (const d of prm.dependencyChanges) {
                const id = str(d.id);
                const provider = providers.get(str(d.provider));
                const pr = str(d.providerRelease);
                const providerQuest = str(provider?.quest) || str(provider?.name) || str(d.provider) || '?';
                const to = pr.includes('@') ? target(pr, providerQuest) : questNode(providerQuest);
                const neededBy = str(d.due) || str((d.neededBy as Record<string, unknown> | undefined)?.date) || str(prm.release.plannedRelease);
                const available = str(d.plannedAvailability) || (pr ? str(byRef.get(pr)?.prm?.release.plannedRelease) : '');
                const status = str(d.status);
                // Only an open dependency change can be late (a completed or cancelled one waits for nothing).
                const deadlineConflict = !DONE.has(status) && !!neededBy && !!available && available > neededBy;
                const state = str(d.state);
                const edgeState: MapEdgeState = status === 'cancelled' || /^(refused|rejected|withdrawn)$/.test(state) ? 'refused'
                    : status === 'completed' || state === 'agreed' || state === 'available' ? 'agreed'
                        : deadlineConflict || risky.includes(`dependency ${id}:`) ? 'atRisk' : 'open';
                const edgeId = `${r.ref}#${id}`;
                edges.push({
                    id: edgeId, kind: 'dependency', from: r.ref, to, state: edgeState, label: `${id} ${str(d.title)}`.trim(),
                    source: { release: r.ref, quest: r.quest, entry: id, ...(prmOf(r) ? { prm: prmOf(r) } : {}) },
                    ...(neededBy ? { neededBy } : {}), ...(available ? { available } : {}), ...(deadlineConflict ? { deadlineConflict: true } : {}),
                });
                if (deadlineConflict) { conflicts.push({ edge: edgeId, release: r.ref, provider: to, neededBy, available }); }
            }
            for (const s of prm.syncPoints) {
                const id = str(s.id);
                const partner = `${str(s.partnerProduct)}@${str(s.partnerRelease)}`;
                const to = target(partner, str(s.partnerQuest) || str(s.partnerProduct));
                const state = str(s.state);
                edges.push({
                    id: `${r.ref}#${id}`, kind: 'syncPoint', from: r.ref, to,
                    state: state === 'agreed' || state === 'decided' ? 'agreed' : risky.includes(`synchronization point ${id}`) ? 'atRisk' : 'open',
                    label: id, source: { release: r.ref, quest: r.quest, entry: id, ...(prmOf(r) ? { prm: prmOf(r) } : {}) },
                });
            }
            for (const o of prm.owedReplays) {
                const id = str(o.id);
                const from = target(`${r.product}@${str(o.version)}`, r.quest);
                const phase = Number(/phase(\d+)/.exec(r.releaseTodo?.process?.phase ?? '')?.[1] ?? 0);
                edges.push({
                    id: `${r.ref}#${id}`, kind: 'owed', from, to: r.ref, state: 'open', label: `${phase && phase <= 3 ? 'take-in' : 'replay'} ${id}`,
                    source: { release: r.ref, quest: r.quest, entry: id, ...(prmOf(r) ? { prm: prmOf(r) } : {}) },
                });
            }
        }
        // The release todo's members in another quest: reference todos placed in a partner's lane.
        const byQuest = new Map<string, Array<{ ref: string; status: string }>>();
        for (const m of r.phaseTodos.flatMap((ph) => ph.members)) {
            if (m.otherQuest) { byQuest.set(m.quest, [...(byQuest.get(m.quest) ?? []), { ref: m.ref, status: m.status }]); }
        }
        for (const [quest, members] of [...byQuest.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
            edges.push({
                id: `${r.ref}#partner:${quest}`, kind: 'partner', from: r.ref, to: questNode(quest),
                state: members.every((m) => DONE.has(m.status)) ? 'agreed' : 'open',
                label: `${members.length} todo${members.length === 1 ? '' : 's'} in ${quest}`,
                source: { release: r.ref, quest: r.quest, todo: members[0].ref },
            });
        }
    }

    // The layout: what a node needs stands left of it (a provider before its owner, the giving line before the receiving
    // one, a partner quest before the release); a synchronization point orders nothing.
    const layoutEdges: LayoutEdge[] = edges.filter((e) => e.kind !== 'syncPoint').map((e) => ({
        id: e.id, before: e.kind === 'owed' ? e.from : e.to, after: e.kind === 'owed' ? e.to : e.from, rank: e.neededBy ?? '',
    }));
    const ids = [...nodes.keys()];
    const order = (id: string): string => { const n = nodes.get(id)!; return `${n.quest}\u0000${n.product ?? ''}\u0000${n.version ?? ''}\u0000${id}`; };
    const layout = layoutReleaseMap(ids, layoutEdges, order);
    const onCycle = new Set(layout.cycles.flat());
    const broken = new Set(layout.broken);
    for (const e of edges) {
        const le = layoutEdges.find((x) => x.id === e.id);
        if (le && onCycle.has(le.before) && onCycle.has(le.after) && layout.cycles.some((c) => c.includes(le.before) && c.includes(le.after))) { e.cycle = true; }
        if (broken.has(e.id)) { e.broken = true; }
    }
    const placed: MapNode[] = ids.map((id) => ({ ...nodes.get(id)!, ...layout.positions[id] }))
        .sort((a, b) => a.column - b.column || a.row - b.row);
    return {
        nodes: placed, edges, cycles: layout.cycles, deadlineConflicts: conflicts,
        quests: [...new Set(owners.map((r) => r.quest))].sort(),
        products: [...new Set(owners.map((r) => r.product))].sort(),
        columns: layout.columns.length,
    };
}
