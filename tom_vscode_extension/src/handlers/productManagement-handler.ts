/**
 * @TOM MANAGEMENT › PRODUCT MANAGEMENT (`tomAi.productManagement`, release_cycles 01b_rcy3): a quest's products and
 * their changes (tools/product-tools.ts over utils/questProducts.ts and utils/productFolder.ts).
 *
 * - **The list:** the window quest's products (a quest picker shows another quest's): `<product>@<quest>`, name,
 *   description, folder (with its repository and whether it is cloned here), projects, releases, candidates count,
 *   folder state and the findings of the last validation. A quest without products shows "no products".
 * - **New product…** ({@link newProductFlow}): id, name, description, projects (a picker over the quest's project
 *   listing), then the folder: proposed beside the first project chosen (`<product>_specs`, editable), an existing
 *   folder picked, or none; a new folder gets `releases/` and a `README.md` (committing is left to you).
 * - Per product: **Edit**, **Projects…**, **Todos** (once `tomAi.showProductTodos` exists), **Open folder**,
 *   **Release planning** / **Start release…** (once their commands exist), **Move to quest…**, **Remove** (only
 *   without releases and candidates; the entry is kept in the folder as `product-deleted.yaml`). **Restore product…**
 *   puts such a product back. Each product action selects the product for the window (services/windowSelection.ts).
 * - Updates: a watcher on the quests' `quest.yaml` and the window's selection, debounced; no timer; Refresh reads the
 *   folders again.
 *
 * Assets: `media/productManagement/`.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { reportException } from './handler_shared.js';
import { registerGatedWebviewViewProvider } from './webviewViewGate';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { readQuestProducts, PRODUCT_ID_PATTERN } from '../utils/questProducts';
import { proposedProductFolder } from '../utils/productFolder';
import {
    createProductImpl, liveProductToolsDeps, moveProductImpl, questProductInfos, removeProductImpl, restoreProductImpl, updateProductImpl,
    type ProductInfo, type ProductToolsDeps,
} from '../tools/product-tools';
import { windowSelection } from '../services/windowSelection';

export const PRODUCT_MANAGEMENT_VIEW_ID = 'tomAi.productManagement';
export const PRODUCT_MANAGEMENT_COMMAND = 'tomAi.showProductManagement';

/** The commands of later todos the view links to once they are registered. */
export const PRODUCT_LINKED_COMMANDS = {
    todos: 'tomAi.showProductTodos',
    releasePlanning: 'tomAi.showReleasePlanning',
    startRelease: 'tomAi.startRelease',
} as const;

/** One choice of a pick. */
export interface ProductPickItem { label: string; description?: string; detail?: string; value: string; picked?: boolean }

/** How the flows ask; the live one is VS Code's quick pick and input box, the tests answer from a script. */
export interface ProductDialog {
    pick(items: ProductPickItem[], title: string): Promise<string | undefined>;
    pickMany(items: ProductPickItem[], title: string): Promise<string[] | undefined>;
    input(o: { title: string; prompt: string; value?: string; validate?: (value: string) => string | undefined }): Promise<string | undefined>;
    confirm(message: string, detail: string, button: string): Promise<boolean>;
    /** A folder picked in the file dialog (absolute), or undefined. */
    pickFolder(title: string, defaultFolder?: string): Promise<string | undefined>;
}

export const liveProductDialog: ProductDialog = {
    pick: async (items, title) => (await vscode.window.showQuickPick(items, { title, ignoreFocusOut: true }))?.value,
    pickMany: async (items, title) => (await vscode.window.showQuickPick(items, { title, canPickMany: true, ignoreFocusOut: true }))?.map((i) => i.value),
    input: (o) => Promise.resolve(vscode.window.showInputBox({ title: o.title, prompt: o.prompt, value: o.value, ignoreFocusOut: true, validateInput: o.validate ? (v) => o.validate!(v.trim()) ?? null : undefined }))
        .then((v) => (v === undefined ? undefined : v.trim())),
    confirm: async (message, detail, button) => (await vscode.window.showWarningMessage(message, { modal: true, detail }, button)) === button,
    pickFolder: async (title, defaultFolder) => (await vscode.window.showOpenDialog({
        title, canSelectFiles: false, canSelectFolders: true, canSelectMany: false, ...(defaultFolder ? { defaultUri: vscode.Uri.file(defaultFolder) } : {}),
    }))?.[0]?.fsPath,
};

/** A flow's outcome: a line for the view, and the product to select. */
export interface FlowResult { message?: string; error?: string; select?: string }

const parse = (s: string): Record<string, unknown> & { ok: boolean; error?: string } => JSON.parse(s);

/** The quest's projects as picker items: id, path relative to the root; `selected` checked. */
async function projectItems(deps: ProductToolsDeps, quest: string, selected: readonly string[]): Promise<ProductPickItem[] | undefined> {
    const projects = await deps.listProjects(quest);
    if (!projects) { return undefined; }
    const root = deps.root() ?? '';
    return projects.map((p) => ({ label: p.id, description: path.relative(root, p.absolutePath).split(path.sep).join('/'), value: p.id, picked: selected.includes(p.id) }));
}

/** Ask for the projects (the picker over the quest's listing, preselected); undefined when cancelled. */
async function askProjects(deps: ProductToolsDeps, dialog: ProductDialog, quest: string, selected: readonly string[], title: string): Promise<string[] | undefined> {
    const items = await projectItems(deps, quest, selected);
    if (!items) { return [...selected]; }
    return dialog.pickMany(items, title);
}

/** New product…: id, name, description, projects, folder. */
export async function newProductFlow(deps: ProductToolsDeps, dialog: ProductDialog, quest: string): Promise<FlowResult> {
    const questsRoot = deps.questsRoot() ?? '';
    const taken = new Set(readQuestProducts(questsRoot, quest).map((p) => p.id));
    const id = await dialog.input({
        title: `New product of ${quest} (1/5)`, prompt: 'The product id: lower case, digits and _, starting with a letter',
        validate: (v) => (!PRODUCT_ID_PATTERN.test(v) ? 'Lower case, digits and _, starting with a letter.' : taken.has(v) ? `${quest} has a product "${v}" already.` : undefined),
    });
    if (!id) { return {}; }
    const name = await dialog.input({ title: `New product ${id} (2/5)`, prompt: 'The display name', validate: (v) => (v ? undefined : 'A name is required.') });
    if (!name) { return {}; }
    const description = await dialog.input({ title: `New product ${id} (3/5)`, prompt: 'One paragraph describing it (optional)' });
    if (description === undefined) { return {}; }
    const projects = await askProjects(deps, dialog, quest, [], `New product ${id} (4/5): its projects`);
    if (projects === undefined) { return {}; }
    const root = deps.root() ?? '';
    const listed = await deps.listProjects(quest);
    const first = projects.length ? listed?.find((p) => p.id === projects[0])?.absolutePath : undefined;
    const proposed = proposedProductFolder(root, id, first);
    const how = await dialog.pick([
        ...(proposed ? [{ label: `New folder ${proposed}`, description: 'beside the first project; editable next', value: 'new' }] : []),
        { label: 'A new folder elsewhere…', value: 'newElsewhere' },
        { label: 'An existing folder…', value: 'existing' },
        { label: 'No folder', description: 'a product without a specification', value: 'none' },
    ], `New product ${id} (5/5): its folder`);
    if (!how) { return {}; }
    let folder: string | undefined;
    let createFolder = false;
    if (how === 'existing') {
        const abs = await dialog.pickFolder(`The folder of ${id}`, root);
        if (!abs) { return {}; }
        folder = path.relative(root, abs).split(path.sep).join('/');
    } else if (how === 'new' || how === 'newElsewhere') {
        folder = await dialog.input({ title: `The new folder of ${id}`, prompt: 'A path relative to the Tom root', value: how === 'new' ? proposed : '', validate: (v) => (v ? undefined : 'A path is required.') });
        if (!folder) { return {}; }
        createFolder = true;
    }
    const r = parse(await createProductImpl(deps, { questId: quest, id, name, ...(description ? { description } : {}), ...(folder ? { folder } : {}), ...(projects.length ? { projects } : {}), createFolder }));
    if (!r.ok) { return { error: `New product: ${r.error}` }; }
    return { message: `Created ${String(r.product)}.${r.note ? ` ${String(r.note)}` : ''}`, select: String(r.product) };
}

/** Edit: name, description, folder. */
export async function editProductFlow(deps: ProductToolsDeps, dialog: ProductDialog, info: ProductInfo): Promise<FlowResult> {
    const name = await dialog.input({ title: `Edit ${info.ref} (1/3)`, prompt: 'The display name', value: info.name, validate: (v) => (v ? undefined : 'A name is required.') });
    if (!name) { return {}; }
    const description = await dialog.input({ title: `Edit ${info.ref} (2/3)`, prompt: 'One paragraph (empty: none)', value: info.description ?? '' });
    if (description === undefined) { return {}; }
    const folder = await dialog.input({ title: `Edit ${info.ref} (3/3)`, prompt: 'The folder, relative to the Tom root (empty: none)', value: info.folder ?? '' });
    if (folder === undefined) { return {}; }
    const r = parse(await updateProductImpl(deps, { product: info.ref, name, description, folder }));
    return r.ok ? { message: `Saved ${info.ref}.`, select: info.ref } : { error: `Edit: ${r.error}`, select: info.ref };
}

/** Projects…: the picker, preselected. */
export async function projectsFlow(deps: ProductToolsDeps, dialog: ProductDialog, info: ProductInfo): Promise<FlowResult> {
    const projects = await askProjects(deps, dialog, info.quest, info.projects, `The projects of ${info.ref}`);
    if (projects === undefined) { return { select: info.ref }; }
    const r = parse(await updateProductImpl(deps, { product: info.ref, projects }));
    return r.ok ? { message: `${info.ref}: ${projects.length} project(s).`, select: info.ref } : { error: `Projects: ${r.error}`, select: info.ref };
}

/** Move to quest…: a quest picker, then tomAi_moveProduct. */
export async function moveFlow(deps: ProductToolsDeps, dialog: ProductDialog, info: ProductInfo): Promise<FlowResult> {
    const to = await dialog.pick(deps.quests().filter((q) => q !== info.quest).map((q) => ({ label: q, value: q })), `Move ${info.ref} to the quest…`);
    if (!to) { return { select: info.ref }; }
    const r = parse(await moveProductImpl(deps, { product: info.ref, toQuest: to }));
    if (!r.ok) { return { error: `Move: ${r.error}`, select: info.ref }; }
    const moved = (r.movedTodos as string[] | undefined)?.length ?? 0;
    return { message: `Moved ${info.ref} to ${to} with ${moved} todo(s).`, select: String(r.product) };
}

/** Remove: allowed without releases and candidates; asked first. */
export async function removeFlow(deps: ProductToolsDeps, dialog: ProductDialog, info: ProductInfo): Promise<FlowResult> {
    if (!info.removable) { return { error: info.notRemovable ?? `${info.ref} cannot be removed.`, select: info.ref }; }
    const yes = await dialog.confirm(`Remove the product ${info.ref}?`,
        info.folder ? `Its entry is kept in ${info.folder}/product-deleted.yaml (Restore product… puts it back); the folder stays.` : 'It has no folder, so its entry is kept only in the history of quest.yaml.',
        'Remove');
    if (!yes) { return { select: info.ref }; }
    const r = parse(await removeProductImpl(deps, { product: info.ref }));
    return r.ok ? { message: `Removed ${info.ref}.${r.keptIn ? ` Its entry is in ${String(r.keptIn)}.` : ''}` } : { error: `Remove: ${r.error}` };
}

/** Restore product…: a folder holding product-deleted.yaml, into this quest (or the one it came from). */
export async function restoreFlow(deps: ProductToolsDeps, dialog: ProductDialog, quest: string): Promise<FlowResult> {
    const folder = await dialog.pickFolder('The folder of a removed product (it holds product-deleted.yaml)', deps.root());
    if (!folder) { return {}; }
    const r = parse(await restoreProductImpl(deps, { folder, toQuest: quest }));
    return r.ok ? { message: `Restored ${String(r.restored)}.`, select: String(r.restored) } : { error: `Restore: ${r.error}` };
}

/** What the webview shows. */
export interface ProductManagementState {
    quest?: string;
    quests: string[];
    products: ProductInfo[];
    selected?: string;
    /** Which linked commands exist here. */
    commands: { todos: boolean; releasePlanning: boolean; startRelease: boolean };
    message?: string;
    error?: string;
}

class ProductManagementViewProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private watchers: vscode.Disposable[] = [];
    private debounce?: ReturnType<typeof setTimeout>;
    /** The quest shown: the window's until another is picked. */
    private quest?: string;

    constructor(private readonly extensionUri: vscode.Uri, private readonly deps: ProductToolsDeps, private readonly dialog: ProductDialog) {}

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        view.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(this.extensionUri, 'media'),
                vscode.Uri.joinPath(this.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist'),
            ],
        };
        const codiconsUri = view.webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'));
        view.webview.html = loadWebviewHtml(view.webview, 'productManagement', { init: { codiconsUri: codiconsUri.toString() } });
        view.webview.onDidReceiveMessage((msg) => { void this.onMessage(msg); });
        this.watch();
        view.onDidChangeVisibility(() => { if (view.visible) { void this.post(); } });
        view.onDidDispose(() => {
            this.view = undefined;
            this.watchers.forEach((w) => w.dispose());
            this.watchers = [];
            if (this.debounce) { clearTimeout(this.debounce); }
        });
    }

    private shownQuest(): string | undefined {
        return this.quest ?? this.deps.windowQuest();
    }

    async post(message?: string, error?: string): Promise<void> {
        if (!this.view?.visible) { return; }
        try {
            const quest = this.shownQuest();
            const all = await vscode.commands.getCommands(true);
            const state: ProductManagementState = {
                ...(quest ? { quest } : {}),
                quests: this.deps.quests(),
                products: quest ? await questProductInfos(this.deps, quest) : [],
                ...(windowSelection()?.getSelection().product?.ref ? { selected: windowSelection()!.getSelection().product!.ref } : {}),
                commands: {
                    todos: all.includes(PRODUCT_LINKED_COMMANDS.todos),
                    releasePlanning: all.includes(PRODUCT_LINKED_COMMANDS.releasePlanning),
                    startRelease: all.includes(PRODUCT_LINKED_COMMANDS.startRelease),
                },
                ...(message ? { message } : {}),
                ...(error ? { error } : {}),
            };
            void this.view.webview.postMessage({ type: 'state', state });
        } catch (e) {
            reportException('productManagement.post', e);
        }
    }

    private soon(): void {
        if (this.debounce) { clearTimeout(this.debounce); }
        this.debounce = setTimeout(() => { this.debounce = undefined; void this.post(); }, 500);
    }

    private watch(): void {
        const questsRoot = this.deps.questsRoot();
        if (!questsRoot) { return; }
        try {
            const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(questsRoot), '*/quest.yaml'));
            w.onDidCreate(() => this.soon());
            w.onDidChange(() => this.soon());
            w.onDidDelete(() => this.soon());
            this.watchers.push(w);
            const sel = windowSelection()?.onDidChangeSelection(() => this.soon());
            if (sel) { this.watchers.push(sel); }
        } catch (e) {
            reportException('productManagement.watch', e);
        }
    }

    private async info(ref: unknown): Promise<ProductInfo | undefined> {
        if (typeof ref !== 'string') { return undefined; }
        const quest = ref.split('@')[1] ?? this.shownQuest();
        return quest ? (await questProductInfos(this.deps, quest)).find((p) => p.ref === ref) : undefined;
    }

    private async finish(r: FlowResult): Promise<void> {
        if (r.select) { await windowSelection()?.selectProduct(r.select); }
        await this.post(r.message, r.error);
    }

    private async onMessage(msg: { type?: string; ref?: unknown; quest?: unknown }): Promise<void> {
        try {
            const quest = this.shownQuest();
            switch (msg.type) {
                case 'ready':
                case 'refresh':
                    await this.post();
                    return;
                case 'setQuest':
                    this.quest = typeof msg.quest === 'string' && msg.quest ? msg.quest : undefined;
                    await this.post();
                    return;
                case 'newProduct':
                    if (quest) { await this.finish(await newProductFlow(this.deps, this.dialog, quest)); }
                    return;
                case 'restore':
                    if (quest) { await this.finish(await restoreFlow(this.deps, this.dialog, quest)); }
                    return;
            }
            const info = await this.info(msg.ref);
            if (!info) { await this.post(undefined, `${String(msg.ref)} is no product here.`); return; }
            switch (msg.type) {
                case 'select': await this.finish({ select: info.ref }); return;
                case 'edit': await this.finish(await editProductFlow(this.deps, this.dialog, info)); return;
                case 'projects': await this.finish(await projectsFlow(this.deps, this.dialog, info)); return;
                case 'move': await this.finish(await moveFlow(this.deps, this.dialog, info)); return;
                case 'remove': await this.finish(await removeFlow(this.deps, this.dialog, info)); return;
                case 'openFolder':
                    await windowSelection()?.selectProduct(info.ref);
                    if (info.absoluteFolder) { await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(info.absoluteFolder)); }
                    return;
                case 'todos':
                case 'releasePlanning':
                case 'startRelease':
                    await windowSelection()?.selectProduct(info.ref);
                    await vscode.commands.executeCommand(PRODUCT_LINKED_COMMANDS[msg.type], info.ref);
                    return;
            }
        } catch (e) {
            reportException('productManagement.onMessage', e, { type: msg?.type });
        }
    }
}

/** Register PRODUCT MANAGEMENT in @TOM MANAGEMENT and the command that opens it. */
export function registerProductManagementView(context: vscode.ExtensionContext, deps: ProductToolsDeps = liveProductToolsDeps, dialog: ProductDialog = liveProductDialog): void {
    const provider = new ProductManagementViewProvider(context.extensionUri, deps, dialog);
    context.subscriptions.push(
        registerGatedWebviewViewProvider(PRODUCT_MANAGEMENT_VIEW_ID, provider, { webviewOptions: { retainContextWhenHidden: true } }),
        vscode.commands.registerCommand(PRODUCT_MANAGEMENT_COMMAND, async () => {
            await vscode.commands.executeCommand(`${PRODUCT_MANAGEMENT_VIEW_ID}.focus`);
            await provider.post();
        }),
    );
}
