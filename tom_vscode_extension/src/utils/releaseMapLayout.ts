/**
 * The WORKSPACE RELEASE MAP's layout (release_cycles 10_rcy8): nodes in columns, left to right in dependency order —
 * what a node needs stands left of it — computed from "before" pairs (`before` must stand left of `after`).
 *
 * - **Cycles** are the strongly connected components of the "before" graph (Tarjan): every component of more than one
 *   node, or a node before itself. A cycle is broken at its latest edge (the highest `rank`, then the last given) for
 *   the layering only, until no cycle is left; the broken edges are answered so the page can mark them.
 * - **Columns** by longest path: a node with nothing before it in column 0, every other one right of all it needs.
 * - **Rows** within a column by the nodes' `order` key (quest, product, version), so the same map draws the same way.
 *
 * Pure (vscode-free). Tested in `__tests__/releaseMap.test.ts`.
 */

export interface LayoutEdge {
    id: string;
    /** Stands left. */
    before: string;
    after: string;
    /** Which edge of a cycle breaks first: the highest rank (e.g. the latest needed-by date as a sortable string). */
    rank?: string;
}

export interface LayoutResult {
    /** Node id → its column and row. */
    positions: Record<string, { column: number; row: number }>;
    columns: string[][];
    /** The node sets of the cycles (each sorted), in the order of their smallest node. */
    cycles: string[][];
    /** The edges broken to lay the cycles out. */
    broken: string[];
}

/** The strongly connected components of `nodes` with `edges` (Tarjan), those that are cycles. */
export function findCycles(nodes: readonly string[], edges: readonly LayoutEdge[]): string[][] {
    const next = new Map<string, string[]>(nodes.map((n) => [n, []]));
    const selfLoops = new Set<string>();
    for (const e of edges) {
        if (!next.has(e.before) || !next.has(e.after)) { continue; }
        next.get(e.before)!.push(e.after);
        if (e.before === e.after) { selfLoops.add(e.before); }
    }
    let index = 0;
    const idx = new Map<string, number>();
    const low = new Map<string, number>();
    const stack: string[] = [];
    const onStack = new Set<string>();
    const out: string[][] = [];
    const visit = (v: string): void => {
        idx.set(v, index); low.set(v, index); index++;
        stack.push(v); onStack.add(v);
        for (const w of next.get(v) ?? []) {
            if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)); }
            else if (onStack.has(w)) { low.set(v, Math.min(low.get(v)!, idx.get(w)!)); }
        }
        if (low.get(v) === idx.get(v)) {
            const comp: string[] = [];
            let w: string;
            do { w = stack.pop()!; onStack.delete(w); comp.push(w); } while (w !== v);
            if (comp.length > 1 || selfLoops.has(v)) { out.push(comp.sort()); }
        }
    };
    for (const n of nodes) { if (!idx.has(n)) { visit(n); } }
    return out.sort((a, b) => a[0].localeCompare(b[0]));
}

/** Lay `nodes` out (see the module comment); `order` sorts the nodes of a column. */
export function layoutReleaseMap(nodes: readonly string[], edges: readonly LayoutEdge[], order: (id: string) => string = (id) => id): LayoutResult {
    const cycles = findCycles(nodes, edges);
    const broken: string[] = [];
    let live = edges.filter((e) => nodes.includes(e.before) && nodes.includes(e.after));
    // Break each remaining cycle at its latest edge until none is left.
    for (let guard = 0; guard < edges.length + 1; guard++) {
        const left = findCycles(nodes, live);
        if (!left.length) { break; }
        for (const comp of left) {
            const inside = new Set(comp);
            const candidates = live.map((e, i) => ({ e, i })).filter(({ e }) => inside.has(e.before) && inside.has(e.after));
            const latest = candidates.reduce((best, c) => ((c.e.rank ?? '') > (best.e.rank ?? '') || ((c.e.rank ?? '') === (best.e.rank ?? '') && c.i > best.i) ? c : best));
            broken.push(latest.e.id);
            live = live.filter((e) => e !== latest.e);
        }
    }
    // Longest path from the nodes nothing stands before.
    const preds = new Map<string, string[]>(nodes.map((n) => [n, []]));
    for (const e of live) { preds.get(e.after)!.push(e.before); }
    const column = new Map<string, number>();
    const colOf = (n: string, seen: Set<string>): number => {
        if (column.has(n)) { return column.get(n)!; }
        if (seen.has(n)) { return 0; }
        seen.add(n);
        const c = preds.get(n)!.reduce((m, p) => Math.max(m, colOf(p, seen) + 1), 0);
        column.set(n, c);
        return c;
    };
    for (const n of nodes) { colOf(n, new Set()); }
    const columns: string[][] = [];
    for (const n of nodes) { (columns[column.get(n)!] ??= []).push(n); }
    const positions: LayoutResult['positions'] = {};
    columns.forEach((col, c) => {
        col.sort((a, b) => order(a).localeCompare(order(b)));
        col.forEach((n, r) => { positions[n] = { column: c, row: r }; });
    });
    return { positions, columns: columns.map((c) => c ?? []), cycles, broken };
}
