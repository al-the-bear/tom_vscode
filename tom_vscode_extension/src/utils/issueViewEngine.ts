/**
 * The issue panel engine's host side (collab_execution 11_cex1): what the @WS Issues / Tests panels and the three issue
 * views (INCOMING ISSUES, ACCEPTED ISSUES, ISSUE VERIFICATION) share. Its webview side is `media/shared/issueEngine.js`
 * (the multi-select filter, the narrow layout, the search box, greyed repositories).
 *
 * - **The multi-select filter** ({@link matchesFilter}): per facet (status, repository, product, …) a set of values; an
 *   empty set lets every row pass; a row passes when every facet with values holds the row's value.
 * - **The search** ({@link matchesSearch}): every word of the query in one of the row's text fields, any case.
 * - **Batched loading with a cache** ({@link BatchedLoader}): a list of keys (repositories) loaded at most `batchSize` at
 *   a time, each result kept for `ttlMs`; a key whose load fails is **greyed** — kept with its error, not loaded again
 *   until the cache is cleared or its time is up — and the others go on.
 *
 * Pure apart from the loader's own `load` port.
 */

/** Per facet, the values chosen; a facet without values (or not named) lets every row pass. */
export type IssueFilter = Record<string, readonly string[]>;

/** Whether `row` passes `filter`: `valueOf(row, facet)` (one value, or several: any of them) must be chosen in each set facet. */
export function matchesFilter<T>(row: T, filter: IssueFilter, valueOf: (row: T, facet: string) => string | readonly string[] | undefined): boolean {
    for (const [facet, chosen] of Object.entries(filter)) {
        if (!chosen.length) { continue; }
        const v = valueOf(row, facet);
        const values = v === undefined ? [''] : typeof v === 'string' ? [v] : v;
        if (!values.some((x) => chosen.includes(x))) { return false; }
    }
    return true;
}

/** The values a facet takes in `rows`, each with its count, sorted by `order` (known values first), then by name. */
export function facetValues<T>(rows: readonly T[], facet: string, valueOf: (row: T, facet: string) => string | readonly string[] | undefined, order: readonly string[] = []): Array<{ value: string; count: number }> {
    const counts = new Map<string, number>();
    for (const r of rows) {
        const v = valueOf(r, facet);
        for (const x of v === undefined ? [] : typeof v === 'string' ? [v] : v) { counts.set(x, (counts.get(x) ?? 0) + 1); }
    }
    const rank = (x: string): number => { const i = order.indexOf(x); return i < 0 ? order.length : i; };
    return [...counts.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => rank(a.value) - rank(b.value) || a.value.localeCompare(b.value));
}

/** Whether every word of `query` is in one of `fields` (any case); an empty query matches. */
export function matchesSearch(fields: ReadonlyArray<string | undefined>, query: string): boolean {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) { return true; }
    const text = fields.filter((f): f is string => typeof f === 'string').join('\n').toLowerCase();
    return words.every((w) => text.includes(w));
}

/** What a {@link BatchedLoader.loadAll} found. */
export interface BatchedResult<T> {
    /** Each loaded key's value, in the keys' order. */
    values: Array<{ key: string; value: T; cached: boolean }>;
    /** The keys whose load failed (greyed), with the error. */
    greyed: Array<{ key: string; error: string }>;
}

export interface BatchedLoaderOptions<T> {
    load: (key: string) => Promise<T>;
    /** At most this many loads at a time. Default 4. */
    batchSize?: number;
    /** How long a value (and a failure) is kept, in ms. Default 2 minutes. */
    ttlMs?: number;
    now?: () => number;
}

/** Loads keys in batches, keeps each result for a while, greys the keys that fail. */
export class BatchedLoader<T> {
    private readonly cache = new Map<string, { at: number; value?: T; error?: string }>();
    private readonly batchSize: number;
    private readonly ttlMs: number;
    private readonly now: () => number;

    constructor(private readonly opts: BatchedLoaderOptions<T>) {
        this.batchSize = Math.max(1, opts.batchSize ?? 4);
        this.ttlMs = opts.ttlMs ?? 120_000;
        this.now = opts.now ?? (() => Date.now());
    }

    /**
     * Load `keys` (duplicates once), a batch at a time; `onBatch` hears each batch's part as it arrives (the view shows
     * the first repositories while the rest load). A fresh cached value or failure is answered without a load.
     */
    async loadAll(keys: readonly string[], onBatch?: (part: BatchedResult<T>) => void): Promise<BatchedResult<T>> {
        const unique = [...new Set(keys)];
        const fresh = (k: string): { at: number; value?: T; error?: string } | undefined => {
            const c = this.cache.get(k);
            return c && this.now() - c.at < this.ttlMs ? c : undefined;
        };
        const toLoad = unique.filter((k) => !fresh(k));
        const cachedPart = this.collect(unique.filter((k) => !toLoad.includes(k)), true);
        if (cachedPart.values.length || cachedPart.greyed.length) { onBatch?.(cachedPart); }
        for (let i = 0; i < toLoad.length; i += this.batchSize) {
            const batch = toLoad.slice(i, i + this.batchSize);
            await Promise.all(batch.map(async (k) => {
                try {
                    this.cache.set(k, { at: this.now(), value: await this.opts.load(k) });
                } catch (e) {
                    this.cache.set(k, { at: this.now(), error: e instanceof Error ? e.message : String(e) });
                }
            }));
            onBatch?.(this.collect(batch, false));
        }
        // In the keys' order.
        const all = this.collect(unique, false);
        return { values: all.values.map((v) => ({ ...v, cached: !toLoad.includes(v.key) })), greyed: all.greyed };
    }

    /** The cached results of `keys`, values and failures apart. */
    private collect(keys: readonly string[], cached: boolean): BatchedResult<T> {
        const out: BatchedResult<T> = { values: [], greyed: [] };
        for (const k of keys) {
            const c = this.cache.get(k);
            if (!c) { continue; }
            if (c.error !== undefined) { out.greyed.push({ key: k, error: c.error }); } else { out.values.push({ key: k, value: c.value as T, cached }); }
        }
        return out;
    }

    /** Forget `key`'s result, or every result (Refresh). */
    clear(key?: string): void {
        if (key === undefined) { this.cache.clear(); } else { this.cache.delete(key); }
    }
}
