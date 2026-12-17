/* eslint-disable @typescript-eslint/no-require-imports -- the tools and window helpers load on use */
/**
 * The RELEASES tree (`tomAi.releases`), the first view of @TOM RELEASE (release_cycles 10_rcy3), and the status bar
 * item of the window's selected product and release.
 *
 * - **Data:** utils/releaseView.ts `buildReleaseView` (`releasedLimit: 'all'`) over the live inputs
 *   (tools/releaseViewLive.ts), refreshed on the release-view watcher's change event (services/releaseViewWatcher.ts)
 *   and on the window selection's changes; the rows are utils/releasesTreeModel.ts.
 * - **Selection:** a click on a release selects it for the window (its product with it) and opens its RELEASE EXPLORER
 *   page (handlers/releaseExplorer-handler.ts; also the menu's *Open release explorer*), a click on a product
 *   selects the product; the selected row is revealed (`reveal` with `select`), also when the selection was made
 *   elsewhere. *show all* lists every released release of its product.
 * - **Menus** (`view/item/context` by `contextValue`): on a release *Open PRM* (the rendition in the MD Browser, else
 *   the YAML), *Open release process* (tomAi.openProcess on the release todo; another quest's in its window, a closed
 *   one offered to be opened), *Open release folder* (the Explorer); on a product *Release planning*; on *not
 *   migrated* **Migrate** (tomAi_migrateSpecRoot, which asks you first).
 *
 * {@link ReleasesTreeController} is the logic without vscode's tree classes (tested in
 * `__tests__/releasesTree-handler.test.ts`); {@link registerReleasesTree} is the glue.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { buildReleaseView, type ReleaseModel, type ReleaseViewAnswer } from '../utils/releaseView';
import { releaseTreeChildren, releaseTreeParent, releaseTreeRowOf, type ReleaseTreeRow } from '../utils/releasesTreeModel';
import type { WindowSelectionState } from '../services/windowSelection';
import { ReleaseSelectionStatusBar } from '../services/releaseSelectionStatusBar';

export const RELEASES_VIEW_ID = 'tomAi.releases';
export const RELEASES_COMMANDS = {
    click: 'tomAi.releases.click',
    refresh: 'tomAi.releases.refresh',
    migrate: 'tomAi.releases.migrate',
    openPrm: 'tomAi.releases.openPrm',
    openProcess: 'tomAi.releases.openProcess',
    openFolder: 'tomAi.releases.openFolder',
    releasePlanning: 'tomAi.releases.releasePlanning',
    openExplorer: 'tomAi.releases.openExplorer',
    openTodos: 'tomAi.releases.openTodos',
} as const;

export interface ReleasesTreeDeps {
    /** The release view now; undefined without a Tom root. */
    build(): ReleaseViewAnswer | undefined;
    selection(): WindowSelectionState;
    selectRelease(ref: string, quest: string): Promise<unknown>;
    selectProduct(ref: string): Promise<unknown>;
    /** Reveal and select a row in the view. */
    reveal(row: ReleaseTreeRow): Promise<void> | void;
    /** Open the release's RELEASE EXPLORER page (a click on a release, 10_rcy4). */
    openExplorer?(ref: string, quest: string): Promise<unknown> | void;
}

/** The tree's logic: rows, clicks, reveal, refresh. */
export class ReleasesTreeController {
    private answer: ReleaseViewAnswer | undefined;
    private readonly showAll = new Set<string>();
    private readonly listeners = new Set<() => void>();

    constructor(private readonly deps: ReleasesTreeDeps) {}

    /** Called after each refresh (the tree's onDidChangeTreeData). */
    onDidChange(listener: () => void): { dispose(): void } {
        this.listeners.add(listener);
        return { dispose: () => { this.listeners.delete(listener); } };
    }

    /** The view read now (built on first use). */
    view(): ReleaseViewAnswer | undefined {
        if (!this.answer) { this.answer = this.deps.build(); }
        return this.answer;
    }

    /** Read the view again, redraw, reveal the selection. */
    async refresh(): Promise<void> {
        this.answer = this.deps.build();
        for (const l of [...this.listeners]) { l(); }
        await this.revealSelection();
    }

    children(row?: ReleaseTreeRow): ReleaseTreeRow[] {
        const a = this.view();
        return a ? releaseTreeChildren(a, row, { showAll: this.showAll }) : [];
    }

    parent(row: ReleaseTreeRow): ReleaseTreeRow | undefined {
        const a = this.view();
        return a ? releaseTreeParent(a, row, { showAll: this.showAll }) : undefined;
    }

    /** A click: select the release (with its product) or the product; *show all* lists the rest. */
    async click(row: ReleaseTreeRow): Promise<void> {
        if (row.kind === 'release') {
            await this.deps.selectRelease(row.release.ref, row.quest);
            await this.deps.openExplorer?.(row.release.ref, row.quest);
            return;
        }
        if (row.kind === 'product') { await this.deps.selectProduct(row.productRef); return; }
        if (row.kind === 'showAll') {
            this.showAll.add(row.productRef);
            for (const l of [...this.listeners]) { l(); }
        }
    }

    /** Reveal the window's selected release (else product) in the tree. */
    async revealSelection(): Promise<void> {
        const a = this.view();
        if (!a) { return; }
        const at = releaseTreeRowOf(a, this.deps.selection(), { showAll: this.showAll });
        if (!at) { return; }
        if (at.showAll) {
            this.showAll.add(at.showAll);
            for (const l of [...this.listeners]) { l(); }
        }
        await this.deps.reveal(at.row);
    }

    /** The selected release's model, when it is in the view. */
    selectedRelease(): ReleaseModel | undefined {
        const sel = this.deps.selection();
        const a = this.view();
        if (!a || !sel.product || !sel.release) { return undefined; }
        const p = a.products.find((x) => x.product === sel.product!.product && x.quest === sel.product!.quest);
        return p ? [...p.inWork, ...p.planned, ...p.released].find((r) => r.version === sel.release!.version) : undefined;
    }
}

// ---------------------------------------------------------------------------
// The vscode glue
// ---------------------------------------------------------------------------

function treeItem(row: ReleaseTreeRow): vscode.TreeItem {
    const item = new vscode.TreeItem(row.label, row.expandable ? (row.kind === 'quest' || row.kind === 'product' ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed) : vscode.TreeItemCollapsibleState.None);
    item.id = row.id;
    item.contextValue = row.contextValue;
    if (row.description) { item.description = row.description; }
    if (row.tooltip) { item.tooltip = row.tooltip; }
    if (row.icon) { item.iconPath = new vscode.ThemeIcon(row.icon.id, row.icon.color ? new vscode.ThemeColor(row.icon.color) : undefined); }
    if (row.kind === 'release' || row.kind === 'product' || row.kind === 'showAll') {
        item.command = { command: RELEASES_COMMANDS.click, title: 'Select', arguments: [row] };
    }
    if (row.kind === 'group' && row.group === 'inWork') { item.collapsibleState = row.expandable ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None; }
    return item;
}

/**
 * Bring the window of `quest` to the front, or offer to open it when it is closed (`why` names what needs it).
 * Answers whether a window of that quest is now in front or opening.
 */
export async function offerQuestWindow(quest: string, why: string): Promise<boolean> {
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths'); // eslint-disable-line @typescript-eslint/naming-convention
    const qm = require('./questManagement-handler') as typeof import('./questManagement-handler');
    const other = qm.liveQuestWindowLookup.windowOf(quest);
    if (other && await qm.liveQuestWindowLookup.bring(other)) {
        void vscode.window.showInformationMessage(`${why} belongs to quest ${quest}: its window is in front now — do it there.`);
        return true;
    }
    const ai = WsPaths.aiRoot;
    const file = ai ? qm.questWorkspaceFile(ai, quest) : undefined;
    if (!file || !fs.existsSync(file)) { void vscode.window.showWarningMessage(`Quest ${quest} has no window open and no workspace file here.`); return false; }
    const open = await vscode.window.showInformationMessage(`${why} belongs to quest ${quest}, whose window is closed. Open it first?`, { modal: true }, 'Open the quest window');
    if (!open) { return false; }
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(file), { forceNewWindow: true });
    return true;
}

/** *Open release process*: the release todo's process here, else in its quest's window (offered to be opened). */
export async function openReleaseProcessOf(release: Pick<ReleaseModel, 'ref' | 'quest' | 'releaseTodo'>): Promise<void> {
    const todo = release.releaseTodo;
    if (!todo) { void vscode.window.showInformationMessage(`${release.ref} has no release todo.`); return; }
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths'); // eslint-disable-line @typescript-eslint/naming-convention
    if (release.quest === WsPaths.getWorkspaceQuestId()) {
        await vscode.commands.executeCommand('tomAi.openProcess', { quest: release.quest, todoId: todo.id, process: 'tom_specs' });
        return;
    }
    await offerQuestWindow(release.quest, `The process of ${release.ref} (release todo ${todo.id})`);
}

/** *Open PRM*: the release document's rendition in the MD Browser, else its YAML. */
export async function openPrmOf(release: Pick<ReleaseModel, 'folder' | 'product'>): Promise<void> {
    if (!release.folder) { return; }
    const yaml = path.join(release.folder, `${release.product}.prm.tomspecs.yaml`);
    const md = yaml.replace(/\.yaml$/, '.md');
    if (fs.existsSync(md)) {
        const { OPEN_IN_MD_BROWSER_TOOL } = require('../tools/md-browser-tools') as typeof import('../tools/md-browser-tools');
        await OPEN_IN_MD_BROWSER_TOOL.execute({ filePath: md });
    } else if (fs.existsSync(yaml)) {
        await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(yaml));
    }
}

/** Register the view, its commands and the status bar item (activation, after the window selection). */
export function registerReleasesTree(context: vscode.ExtensionContext): ReleasesTreeController {
    const { windowSelection } = require('../services/windowSelection') as typeof import('../services/windowSelection');
    const { liveReleaseViewSources } = require('../tools/releaseViewLive') as typeof import('../tools/releaseViewLive');
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths'); // eslint-disable-line @typescript-eslint/naming-convention
    const changed = new vscode.EventEmitter<ReleaseTreeRow | undefined>();
    let view: vscode.TreeView<ReleaseTreeRow> | undefined;
    const controller = new ReleasesTreeController({
        build: () => { const s = liveReleaseViewSources(); return s ? buildReleaseView(s, { releasedLimit: 'all' }) : undefined; },
        selection: () => windowSelection()?.getSelection() ?? {},
        selectRelease: async (ref, quest) => windowSelection()?.selectRelease(ref, quest),
        selectProduct: async (ref) => windowSelection()?.selectProduct(ref),
        openExplorer: async (ref, quest) => { await vscode.commands.executeCommand('tomAi.showReleaseExplorer', { release: ref, quest, preserveFocus: true }); },
        reveal: async (row) => { if (view?.visible) { try { await view.reveal(row, { select: true, focus: false, expand: true }); } catch { /* not shown yet */ } } },
    });
    const bar = new ReleaseSelectionStatusBar();
    const drawBar = (): void => {
        const quest = WsPaths.getWorkspaceQuestId();
        const hasProducts = !!controller.view()?.products.some((p) => p.quest === quest);
        bar.update(windowSelection()?.getSelection(), controller.selectedRelease(), hasProducts);
    };
    controller.onDidChange(() => { changed.fire(undefined); drawBar(); });
    view = vscode.window.createTreeView(RELEASES_VIEW_ID, {
        treeDataProvider: {
            onDidChangeTreeData: changed.event,
            getChildren: (row?: ReleaseTreeRow) => controller.children(row),
            getParent: (row: ReleaseTreeRow) => controller.parent(row),
            getTreeItem: (row: ReleaseTreeRow) => treeItem(row),
        },
        showCollapseAll: true,
    });
    context.subscriptions.push(view, changed, bar);
    context.subscriptions.push(view.onDidChangeVisibility((e) => { if (e.visible) { void controller.revealSelection(); } }));
    const { releaseViewWatcher } = require('../services/releaseViewWatcher') as typeof import('../services/releaseViewWatcher');
    const watcher = releaseViewWatcher();
    if (watcher) { context.subscriptions.push(watcher.onDidChange(() => { void controller.refresh(); })); }
    const selection = windowSelection();
    if (selection) { context.subscriptions.push(selection.onDidChangeSelection(() => { drawBar(); void controller.revealSelection(); })); }

    context.subscriptions.push(
        vscode.commands.registerCommand(RELEASES_COMMANDS.click, (row: ReleaseTreeRow) => controller.click(row)),
        vscode.commands.registerCommand(RELEASES_COMMANDS.refresh, () => controller.refresh()),
        vscode.commands.registerCommand(RELEASES_COMMANDS.migrate, async (row: ReleaseTreeRow) => {
            if (row?.kind !== 'notMigrated') { return; }
            const { MIGRATE_SPEC_ROOT_TOOL } = require('../tools/release-wide-tools') as typeof import('../tools/release-wide-tools');
            const answer = JSON.parse(await MIGRATE_SPEC_ROOT_TOOL.execute({ product: row.productRef })) as { ok?: boolean; error?: string; release?: string; code?: string };
            if (answer.ok) { void vscode.window.showInformationMessage(`Migrated: ${row.productRef} is ${answer.release}.`); } else if (answer.code !== 'declined') { void vscode.window.showWarningMessage(`Migrate ${row.productRef}: ${answer.error ?? answer.code}`); }
            await controller.refresh();
        }),
        vscode.commands.registerCommand(RELEASES_COMMANDS.openPrm, async (row: ReleaseTreeRow) => { if (row?.kind === 'release') { await openPrmOf(row.release); } }),
        vscode.commands.registerCommand(RELEASES_COMMANDS.openProcess, async (row: ReleaseTreeRow) => { if (row?.kind === 'release') { await openReleaseProcessOf(row.release); } }),
        vscode.commands.registerCommand(RELEASES_COMMANDS.openTodos, async (row: ReleaseTreeRow) => {
            if (row?.kind === 'release') { await vscode.commands.executeCommand('tomAi.showReleaseTodos', { release: row.release.ref, quest: row.quest }); }
        }),
        vscode.commands.registerCommand(RELEASES_COMMANDS.openExplorer, async (row: ReleaseTreeRow) => {
            if (row?.kind === 'release') { await vscode.commands.executeCommand('tomAi.showReleaseExplorer', { release: row.release.ref, quest: row.quest }); }
        }),
        vscode.commands.registerCommand(RELEASES_COMMANDS.openFolder, async (row: ReleaseTreeRow) => {
            if (row?.kind === 'release' && row.release.folder) { await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(row.release.folder)); }
        }),
        vscode.commands.registerCommand(RELEASES_COMMANDS.releasePlanning, async (row: ReleaseTreeRow) => {
            if (row?.kind === 'product') { await vscode.commands.executeCommand('tomAi.showReleasePlanning', row.productRef); }
        }),
    );
    drawBar();
    return controller;
}
