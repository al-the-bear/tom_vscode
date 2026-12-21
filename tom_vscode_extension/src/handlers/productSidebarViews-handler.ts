/**
 * The @TOM PRODUCT side bar's own views (release_cycles 10_rcy7): PRODUCT (`tomAi.product`) and CANDIDATES
 * (`tomAi.productCandidates`), webviews on `media/productSidebar/` (`mode` in the init data), for the window's selected
 * product (services/windowSelection.ts). Their state is utils/productSidebarModel.ts.
 *
 * One {@link ProductSidebarSource} feeds both: it reads once per change — the selection's change event, the release-view
 * watcher's event, the todo files' changes — and both views redraw from that one reading. It subscribes when the first
 * view attaches (the selection and the watcher start after the side bar views are registered).
 *
 * The views write nothing themselves; their buttons call commands and the candidates write path:
 *   - PRODUCT: the picker selects a product; a release selects it (with its product) and focuses @TOM RELEASE; the folder
 *     is revealed in the Explorer; *Start release…* (`tomAi.startRelease`) and *Release lines* (`tomAi.showReleaseLines`)
 *     run once their commands are registered (10_rcy12, 10_rcy9); *Release planning* (`tomAi.showReleasePlanning`);
 *     *Manage…* opens PRODUCT MANAGEMENT, which marks the window's selected product;
 *   - CANDIDATES: *Add to candidates* picks an own todo of the quest that is neither a candidate nor a change item and adds
 *     it through services/releasePlanning.ts (`proposeChangeItem`, as the user); a row's *Show in release planning* and
 *     *Show in todo panel*; *Open release planning*.
 */

import * as vscode from 'vscode';

import { reportException } from './handler_shared.js';
import { registerGatedWebviewViewProvider } from './webviewViewGate';
import {
    buildCandidatesState, buildProductState, PRODUCT_SIDEBAR_VIEW_IDS,
    type CandidatesInput, type ProductSidebarMode, type SidebarProductRecord,
} from '../utils/productSidebarModel';
import type { ProductView } from '../utils/releaseView';
import { RELEASE_LINES_COMMAND } from './releaseLines-handler';

export { PRODUCT_SIDEBAR_VIEW_IDS, RELEASE_LINES_COMMAND };

export const START_RELEASE_COMMAND = 'tomAi.startRelease';
const RELEASE_PLANNING_COMMAND = 'tomAi.showReleasePlanning';
const PRODUCT_MANAGEMENT_COMMAND = 'tomAi.showProductManagement';
const RELEASE_SIDEBAR_FOCUS = 'workbench.view.extension.tomAi-release-sidebar';
const TODO_REVEAL_COMMAND = 'tomAi.todo.reveal';

export interface ProductSidebarDeps {
    /** The window's quest, '' without one. */
    quest(): string;
    products(quest: string): SidebarProductRecord[];
    /** The window's selected product, when there is one. */
    selectedProduct(): { ref: string; product: string; quest: string } | undefined;
    onSelectionChange(fn: () => void): { dispose(): void };
    onReleaseViewChange(fn: () => void): { dispose(): void };
    onTodoFilesChange(fn: () => void): { dispose(): void };
    /** The release view's entry of `<product>@<quest>`. */
    productView(ref: string): ProductView | undefined;
    /** `planReleaseCandidates` for `<product>@<quest>`, or its refusal. */
    candidates(ref: string): CandidatesInput['listed'];
    holderTitle(ref: string): string | undefined;
    hasCommand(id: string): Promise<boolean>;
    execute(command: string, ...args: unknown[]): Promise<unknown>;
    selectProduct(ref: string): Promise<string | undefined>;
    selectRelease(ref: string, quest: string): Promise<string | undefined>;
    revealFolder(folder: string): Promise<void>;
    /** An own todo of `quest` that is neither a candidate nor a change item, picked; its id, or undefined. */
    pickOwnTodo(quest: string, exclude: ReadonlySet<string>): Promise<string | undefined>;
    /** Add `<quest>/<todo>` to the product's candidates (the write path, as the user). */
    addCandidate(product: string, todo: string, quest: string): { ok: true; record?: string } | { ok: false; error: string };
}

/** The one reading both views share. */
export class ProductSidebarSource {
    private cached?: { quest: string; products: SidebarProductRecord[]; selected?: string; view?: ProductView; listed?: CandidatesInput['listed'] };
    private readonly listeners = new Set<() => void>();
    private subscriptions: Array<{ dispose(): void }> = [];

    constructor(private readonly deps: ProductSidebarDeps) {}

    start(): void {
        if (this.subscriptions.length) { return; }
        const changed = (): void => { this.cached = undefined; for (const l of [...this.listeners]) { l(); } };
        this.subscriptions = [this.deps.onSelectionChange(changed), this.deps.onReleaseViewChange(changed), this.deps.onTodoFilesChange(changed)];
    }

    onDidChange(fn: () => void): { dispose(): void } {
        this.listeners.add(fn);
        return { dispose: () => { this.listeners.delete(fn); } };
    }

    dispose(): void {
        for (const s of this.subscriptions.splice(0)) { s.dispose(); }
        this.listeners.clear();
    }

    /** Read again on the next state (after a write of the view's own). */
    invalidate(): void { this.cached = undefined; }

    read(): NonNullable<ProductSidebarSource['cached']> {
        if (this.cached) { return this.cached; }
        const quest = this.deps.quest();
        const products = quest ? this.deps.products(quest) : [];
        const sel = this.deps.selectedProduct();
        const selected = sel && sel.quest === quest && products.some((p) => p.id === sel.product) ? sel.product : undefined;
        const ref = selected ? `${selected}@${quest}` : undefined;
        this.cached = {
            quest, products, ...(selected ? { selected } : {}),
            ...(ref ? { view: this.deps.productView(ref), listed: this.deps.candidates(ref) } : {}),
        };
        return this.cached;
    }

    /** The selected product's ref, when there is one. */
    get productRef(): string | undefined {
        const r = this.read();
        return r.selected ? `${r.selected}@${r.quest}` : undefined;
    }

    async state(mode: ProductSidebarMode): Promise<unknown> {
        const r = this.read();
        if (mode === 'product') {
            const [startRelease, releaseLines] = await Promise.all([this.deps.hasCommand(START_RELEASE_COMMAND), this.deps.hasCommand(RELEASE_LINES_COMMAND)]);
            return buildProductState({ quest: r.quest, products: r.products, ...(r.selected ? { selected: r.selected } : {}), ...(r.view ? { view: r.view } : {}), commands: { startRelease, releaseLines } });
        }
        return buildCandidatesState({ quest: r.quest, products: r.products, ...(r.selected ? { selected: r.selected } : {}), ...(r.listed ? { listed: r.listed } : {}), holderTitle: (h) => this.deps.holderTitle(h) });
    }
}

export interface SidebarWebview { postMessage(m: unknown): Thenable<boolean> | Promise<boolean> }

export interface ProductSidebarMessage { type?: string; ref?: string; quest?: string; member?: string; record?: string; folder?: string }

/** One view: posts its state (with the last action's note), runs its page's buttons. */
export class ProductSidebarView {
    private webview?: SidebarWebview;
    private note?: { ok: boolean; text: string };

    constructor(readonly mode: ProductSidebarMode, private readonly source: ProductSidebarSource, private readonly deps: ProductSidebarDeps) {}

    attach(webview: SidebarWebview): { dispose(): void } {
        this.webview = webview;
        this.source.start();
        return this.source.onDidChange(() => { void this.post(); });
    }

    async post(): Promise<void> {
        if (!this.webview) { return; }
        try {
            const state = await this.source.state(this.mode) as Record<string, unknown>;
            void this.webview.postMessage({ type: 'state', state: { ...state, ...(this.note ? { note: this.note } : {}) } });
        } catch (e) {
            reportException(`productSidebar.${this.mode}`, e);
            void this.webview.postMessage({ type: 'state', state: { mode: this.mode, quest: '', picker: [], sections: [], buttons: { startRelease: false, releaseLines: false }, empty: { kind: 'error', text: `The product could not be read: ${(e as Error).message}` } } });
        }
    }

    private async said(ok: boolean, text: string): Promise<void> {
        this.note = { ok, text };
        this.source.invalidate();
        await this.post();
    }

    /** A page message (see the module comment). */
    async handle(msg: ProductSidebarMessage): Promise<void> {
        const product = this.source.productRef;
        switch (msg?.type) {
            case 'ready':
            case 'refresh':
                this.note = undefined;
                this.source.invalidate();
                await this.post();
                return;
            case 'pickProduct':
                if (msg.ref) { const error = await this.deps.selectProduct(msg.ref); if (error) { await this.said(false, error); } }
                return;
            case 'openRelease':
                if (msg.ref && msg.quest) {
                    const error = await this.deps.selectRelease(msg.ref, msg.quest);
                    if (error) { await this.said(false, error); return; }
                    await this.deps.execute(RELEASE_SIDEBAR_FOCUS);
                }
                return;
            case 'revealFolder':
                if (msg.folder) { await this.deps.revealFolder(msg.folder); }
                return;
            case 'startRelease':
                if (product) { await this.deps.execute(START_RELEASE_COMMAND, { product }); }
                return;
            case 'releaseLines':
                if (product) { await this.deps.execute(RELEASE_LINES_COMMAND, { product }); }
                return;
            case 'releasePlanning':
            case 'openPlanning':
                if (product) { await this.deps.execute(RELEASE_PLANNING_COMMAND, { product }); }
                return;
            case 'manage':
                await this.deps.execute(PRODUCT_MANAGEMENT_COMMAND);
                return;
            case 'showInPlanning':
                if (product && msg.member) { await this.deps.execute(RELEASE_PLANNING_COMMAND, { product, candidate: msg.member }); }
                return;
            case 'showInTodoPanel':
                if (msg.record) { await this.deps.execute(TODO_REVEAL_COMMAND, msg.record); }
                return;
            case 'add': {
                if (!product) { return; }
                const r = this.source.read();
                const listed = r.listed && r.listed.ok ? r.listed.candidates : [];
                const exclude = new Set(listed.flatMap((c) => [c.member, c.record].filter((x): x is string => !!x)));
                const todo = await this.deps.pickOwnTodo(r.quest, exclude);
                if (!todo) { return; }
                const added = this.deps.addCandidate(product, todo, r.quest);
                await this.said(added.ok, added.ok ? `${r.quest}/${todo} is a candidate of ${product} now.` : added.error);
                return;
            }
        }
    }
}

class ProductSidebarViewProvider implements vscode.WebviewViewProvider {
    constructor(private readonly extensionUri: vscode.Uri, private readonly view: ProductSidebarView) {}

    resolveWebviewView(webviewView: vscode.WebviewView): void {
        const { loadWebviewHtml } = require('../utils/webviewLoader') as typeof import('../utils/webviewLoader');
        webviewView.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')] };
        webviewView.webview.html = loadWebviewHtml(webviewView.webview, 'productSidebar', { init: { mode: this.view.mode } });
        const sub = this.view.attach(webviewView.webview);
        webviewView.webview.onDidReceiveMessage((m: ProductSidebarMessage) => {
            this.view.handle(m).catch((e) => reportException(`productSidebar.${this.view.mode}.${m?.type}`, e));
        });
        webviewView.onDidChangeVisibility(() => { if (webviewView.visible) { void this.view.post(); } });
        webviewView.onDidDispose(() => sub.dispose());
    }
}

/** Is `entry` a candidate or change item of any product, or a group, pointer or release todo (not offered to Add)? */
function notOffered(entry: Record<string, unknown>): boolean {
    return typeof entry.ref === 'string' || !!entry.group_kind || entry.status === 'group' || Array.isArray(entry.comprised_of)
        || !!entry.change_item || entry.status === 'completed' || entry.status === 'cancelled';
}

/** The live ports. */
export function liveProductSidebarDeps(): ProductSidebarDeps {
    const none = { dispose: (): void => undefined };
    const selection = (): import('../services/windowSelection').WindowSelection | undefined => (require('../services/windowSelection') as typeof import('../services/windowSelection')).windowSelection();
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the module's export
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    const planning = (): import('../services/releasePlanning').PlanningPorts => (require('../tools/release-planning-tools') as typeof import('../tools/release-planning-tools')).livePlanningPorts();
    return {
        quest: () => { const q = WsPaths.getWorkspaceQuestId(); return q && q !== 'default' ? q : ''; },
        products: (quest) => {
            const { readQuestProducts } = require('../utils/questProducts') as typeof import('../utils/questProducts');
            return readQuestProducts(WsPaths.ai('quests') ?? '', quest);
        },
        selectedProduct: () => selection()?.getSelection().product,
        onSelectionChange: (fn) => selection()?.onDidChangeSelection(() => fn()) ?? none,
        onReleaseViewChange: (fn) => {
            const { releaseViewWatcher } = require('../services/releaseViewWatcher') as typeof import('../services/releaseViewWatcher');
            return releaseViewWatcher()?.onDidChange(fn) ?? none;
        },
        onTodoFilesChange: (fn) => {
            const questsRoot = WsPaths.ai('quests');
            if (!questsRoot) { return none; }
            const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(questsRoot), '**/*.todo.yaml'));
            let timer: ReturnType<typeof setTimeout> | undefined;
            const soon = (): void => { if (timer) { clearTimeout(timer); } timer = setTimeout(() => { timer = undefined; fn(); }, 400); };
            const subs = [w, w.onDidChange(soon), w.onDidCreate(soon), w.onDidDelete(soon)];
            return { dispose: () => { if (timer) { clearTimeout(timer); } for (const s of subs) { s.dispose(); } } };
        },
        productView: (ref) => {
            const { liveReleaseViewSources } = require('../tools/releaseViewLive') as typeof import('../tools/releaseViewLive');
            const { buildReleaseView } = require('../utils/releaseView') as typeof import('../utils/releaseView');
            const sources = liveReleaseViewSources();
            return sources ? buildReleaseView(sources, { product: ref, releasedLimit: 1 }).products[0] : undefined;
        },
        candidates: (ref) => {
            const { planReleaseCandidates } = require('../services/releasePlanning') as typeof import('../services/releasePlanning');
            const r = planReleaseCandidates(planning(), { product: ref });
            return r.ok ? { ok: true, candidates: r.candidates, ...(listedGroup(ref) ? { group: listedGroup(ref) } : {}) } : { ok: false, code: r.code, error: r.error };
        },
        holderTitle: (ref) => {
            const { liveTodoResolver } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
            const i = ref.indexOf('/');
            const t = i > 0 ? liveTodoResolver().find(ref.slice(0, i), ref.slice(i + 1))?.entry.title : undefined;
            return typeof t === 'string' ? t : undefined;
        },
        hasCommand: async (id) => (await vscode.commands.getCommands(true)).includes(id),
        execute: async (command, ...args) => vscode.commands.executeCommand(command, ...args),
        selectProduct: async (ref) => { const r = await selection()?.selectProduct(ref); return r && !r.ok ? r.error : undefined; },
        selectRelease: async (ref, quest) => { const r = await selection()?.selectRelease(ref, quest); return r && !r.ok ? r.error : undefined; },
        revealFolder: async (folder) => {
            const root = WsPaths.tomRoot;
            if (!root) { return; }
            const path = require('path') as typeof import('path');
            await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(path.join(root, folder)));
        },
        pickOwnTodo: async (quest, exclude) => {
            const { liveTodoResolver } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
            const items = liveTodoResolver().liveEntries(quest)
                .filter((t) => !notOffered(t.entry) && !exclude.has(`${quest}/${String(t.entry.id)}`) && !t.fileName.startsWith('issues'))
                .map((t) => ({ label: String(t.entry.id), description: typeof t.entry.title === 'string' ? t.entry.title : '', id: String(t.entry.id) }));
            if (!items.length) { void vscode.window.showInformationMessage(`Quest ${quest} has no todo to add: every open todo is a candidate, a change item or a group.`); return undefined; }
            return (await vscode.window.showQuickPick(items, { title: 'Add to candidates: which todo of this quest?', matchOnDescription: true }))?.id;
        },
        addCandidate: (product, todo, quest) => {
            const { proposeChangeItem } = require('../services/releasePlanning') as typeof import('../services/releasePlanning');
            const r = proposeChangeItem(planning(), { product, todo }, { actor: 'user', quest });
            return r.ok ? { ok: true, record: r.record } : { ok: false, error: r.error };
        },
    };
}

/** The product's candidates group id, when it has one. */
function listedGroup(ref: string): string | undefined {
    const { listCandidates } = require('../services/releaseCandidates') as typeof import('../services/releaseCandidates');
    const { liveCandidatePorts } = require('../tools/releaseCandidatesLive') as typeof import('../tools/releaseCandidatesLive');
    const r = listCandidates(liveCandidatePorts(), ref);
    return r.ok ? r.group : undefined;
}

/** Register PRODUCT and CANDIDATES (in @TOM PRODUCT), sharing one source. */
export function registerProductSidebarViews(context: vscode.ExtensionContext, deps: ProductSidebarDeps = liveProductSidebarDeps()): vscode.Disposable[] {
    const source = new ProductSidebarSource(deps);
    return [
        { dispose: () => source.dispose() },
        ...(Object.keys(PRODUCT_SIDEBAR_VIEW_IDS) as ProductSidebarMode[]).map((mode) => registerGatedWebviewViewProvider(PRODUCT_SIDEBAR_VIEW_IDS[mode],
            new ProductSidebarViewProvider(context.extensionUri, new ProductSidebarView(mode, source, deps)), { webviewOptions: { retainContextWhenHidden: true } })),
    ];
}
