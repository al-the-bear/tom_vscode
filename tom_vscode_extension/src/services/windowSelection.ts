/**
 * The window's selected product and release (release_cycles 01b_rcy2): what the product and release views, the
 * status bar and the product tools of this window follow.
 *
 * - The **product** is `<product>@<quest>` (utils/questProducts.ts); the **release** `<product>@<version>` with
 *   its quest. Both are window state (`context.workspaceState`): kept across reloads, written to no file.
 * - Selecting a release selects its product; selecting another product clears a release of another product.
 * - Read, the selection is checked against the quest records (`readQuestProducts`): a product removed or moved
 *   meanwhile reads as no selection, and its release with it.
 * - A selection naming a product or release that is gone is cleared ({@link WindowSelection.clearGone}, on every change
 *   of the release view's watcher, services/releaseViewWatcher.ts).
 * - Default: no release; the product is the window quest's product when that quest has exactly one, else none. A
 *   product cleared by hand stays cleared (the default does not come back).
 *
 * vscode-free (the state and the quests folder are given); the commands are in handlers/windowSelection-handler.ts.
 * Tested in `__tests__/windowSelection.test.ts`.
 */

import { parseProductRef, readQuestProducts } from '../utils/questProducts';

/** The key of the selection in the window's state. */
export const WINDOW_SELECTION_KEY = 'tomAi.windowSelection';

/** A version: starts with a digit (or `v` and a digit), then letters, digits, `.`, `_`, `+`, `-`. */
const VERSION_PATTERN = /^v?\d[A-Za-z0-9._+-]*$/;

/** What is stored: `product` null = cleared by hand; undefined = the default. */
interface StoredSelection {
    product?: string | null;
    release?: { product: string; quest: string; version: string } | null;
}

export interface SelectedProduct {
    /** `<product>@<quest>`. */
    ref: string;
    product: string;
    quest: string;
    name: string;
    /** Whether it is the default (the window quest's only product), not a choice. */
    isDefault: boolean;
}

export interface SelectedRelease {
    /** `<product>@<version>`. */
    ref: string;
    product: string;
    quest: string;
    version: string;
}

export interface WindowSelectionState {
    product?: SelectedProduct;
    release?: SelectedRelease;
}

/** The window state the selection is kept in (a `vscode.Memento`'s two methods). */
export interface SelectionMemento {
    get<T>(key: string): T | undefined;
    update(key: string, value: unknown): Thenable<void> | Promise<void> | void;
}

export interface WindowSelectionDeps {
    state: SelectionMemento;
    /** `_ai/quests` (absolute), or undefined without an `_ai`. */
    questsRoot(): string | undefined;
    /** The window's quest, or '' without one. */
    windowQuest(): string;
}

export type SelectionResult = { ok: true; selection: WindowSelectionState } | { ok: false; error: string };

/** `<product>@<version>`; undefined when it is not one. */
export function parseReleaseRef(ref: string): { product: string; version: string } | undefined {
    const m = /^([a-z][a-z0-9_]*)@(.+)$/.exec(ref.trim());
    return m && VERSION_PATTERN.test(m[2]) ? { product: m[1], version: m[2] } : undefined;
}

export class WindowSelection {
    private readonly listeners = new Set<(selection: WindowSelectionState) => void>();

    constructor(private readonly deps: WindowSelectionDeps) {}

    /** Called with the selection whenever it changes; answers a disposable. */
    onDidChangeSelection(listener: (selection: WindowSelectionState) => void): { dispose(): void } {
        this.listeners.add(listener);
        return { dispose: () => { this.listeners.delete(listener); } };
    }

    /** The selection now, checked against the quest records. */
    getSelection(): WindowSelectionState {
        const stored = this.stored();
        const product = stored.product === undefined ? this.defaultProduct() : stored.product === null ? undefined : this.product(stored.product, false);
        if (!product) { return {}; }
        const r = stored.release;
        const release = r && r.product === product.product && r.quest === product.quest && VERSION_PATTERN.test(r.version)
            ? { ref: `${r.product}@${r.version}`, product: r.product, quest: r.quest, version: r.version }
            : undefined;
        return { product, ...(release ? { release } : {}) };
    }

    /**
     * Select a product (`<product>@<quest>`, or a bare `<product>` of the window's quest), or clear it (undefined).
     * A release of another product is cleared with it.
     */
    async selectProduct(ref: string | undefined): Promise<SelectionResult> {
        const stored = this.stored();
        if (ref === undefined) {
            await this.write({ product: null, release: null });
            return { ok: true, selection: this.getSelection() };
        }
        const parsed = parseProductRef(ref);
        const quest = parsed?.quest ?? this.deps.windowQuest();
        if (!parsed || !quest) { return { ok: false, error: `"${ref}" is no product: <product>@<quest>, or <product> of this window's quest.` }; }
        const product = this.product(`${parsed.product}@${quest}`, false);
        if (!product) { return { ok: false, error: `Quest ${quest} has no product "${parsed.product}".` }; }
        const keepRelease = stored.release && stored.release.product === product.product && stored.release.quest === product.quest;
        await this.write({ product: product.ref, release: keepRelease ? stored.release : null });
        return { ok: true, selection: this.getSelection() };
    }

    /**
     * Select a release (`<product>@<version>`; its quest: `quest`, else the selected product's when it is that
     * product, else the window's) — its product is selected with it — or clear it (undefined).
     */
    async selectRelease(ref: string | undefined, quest?: string): Promise<SelectionResult> {
        const stored = this.stored();
        if (ref === undefined) {
            await this.write({ ...stored, release: null });
            return { ok: true, selection: this.getSelection() };
        }
        const parsed = parseReleaseRef(ref);
        if (!parsed) { return { ok: false, error: `"${ref}" is no release: <product>@<version>, the version starting with a digit.` }; }
        const current = this.getSelection().product;
        const inQuest = quest ?? (current?.product === parsed.product ? current.quest : this.deps.windowQuest());
        if (!inQuest) { return { ok: false, error: `"${ref}" names no quest and the window has none.` }; }
        const product = this.product(`${parsed.product}@${inQuest}`, false);
        if (!product) { return { ok: false, error: `Quest ${inQuest} has no product "${parsed.product}".` }; }
        await this.write({ product: product.ref, release: { product: product.product, quest: product.quest, version: parsed.version } });
        return { ok: true, selection: this.getSelection() };
    }

    /**
     * Clear what names something gone (called on every change of the release view's watcher): a stored product no
     * quest record lists any more goes back to the default, a stored release `releaseExists` denies is cleared.
     * Answers whether anything was cleared.
     */
    async clearGone(releaseExists: (quest: string, product: string, version: string) => boolean): Promise<boolean> {
        const stored = this.stored();
        let next: StoredSelection = { ...stored };
        let changed = false;
        if (typeof stored.product === 'string' && !this.product(stored.product, false)) {
            next = { release: null };
            changed = true;
        }
        const r = next.release;
        if (r && (!this.product(`${r.product}@${r.quest}`, false) || !releaseExists(r.quest, r.product, r.version))) {
            next = { ...next, release: null };
            changed = true;
        }
        if (changed) { await this.write(next); }
        return changed;
    }

    private stored(): StoredSelection {
        const v = this.deps.state.get<StoredSelection>(WINDOW_SELECTION_KEY);
        return v && typeof v === 'object' ? v : {};
    }

    private async write(next: StoredSelection): Promise<void> {
        await this.deps.state.update(WINDOW_SELECTION_KEY, next);
        const selection = this.getSelection();
        for (const l of [...this.listeners]) {
            try { l(selection); } catch { /* a listener's failure is its own */ }
        }
    }

    /** A product ref checked against its quest's record; undefined when it is not there (removed, moved). */
    private product(ref: string, isDefault: boolean): SelectedProduct | undefined {
        const parsed = parseProductRef(ref);
        const root = this.deps.questsRoot();
        if (!parsed?.quest || !root) { return undefined; }
        const found = readQuestProducts(root, parsed.quest).find((p) => p.id === parsed.product);
        return found ? { ref: `${found.id}@${parsed.quest}`, product: found.id, quest: parsed.quest, name: found.name, isDefault } : undefined;
    }

    /** The window quest's product when it has exactly one. */
    private defaultProduct(): SelectedProduct | undefined {
        const quest = this.deps.windowQuest();
        const root = this.deps.questsRoot();
        if (!quest || !root) { return undefined; }
        const products = readQuestProducts(root, quest);
        return products.length === 1 ? this.product(`${products[0].id}@${quest}`, true) : undefined;
    }
}

let instance: WindowSelection | undefined;

/** The window's selection, once {@link initWindowSelection} ran (activation). */
export function windowSelection(): WindowSelection | undefined {
    return instance;
}

/** Create the window's selection (activation). */
export function initWindowSelection(deps: WindowSelectionDeps): WindowSelection {
    instance = new WindowSelection(deps);
    return instance;
}
