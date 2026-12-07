/**
 * The commands of the window's selected product and release (services/windowSelection.ts, 01b_rcy2):
 *
 * - `tomAi.selectProduct [ref]`: select `<product>@<quest>` (or a bare `<product>` of the window's quest); without
 *   an argument a QuickPick of every quest's products, and *No product*.
 * - `tomAi.selectRelease [ref] [quest]`: select `<product>@<version>`, which selects its product too; without an
 *   argument a QuickPick of the selected product's releases (the folders under its product folder's
 *   `releases/`), and *No release*. Without a selected product it asks for the product first.
 *
 * Both answer the selection (or undefined when the pick was dismissed); a refused ref is shown as a warning.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { initWindowSelection, type SelectionResult, type WindowSelection, type WindowSelectionState } from '../services/windowSelection';
import { readQuestProducts } from '../utils/questProducts';
import { WsPaths } from '../utils/workspacePaths';

export const SELECT_PRODUCT_COMMAND = 'tomAi.selectProduct';
export const SELECT_RELEASE_COMMAND = 'tomAi.selectRelease';

function questsRoot(): string | undefined {
    return WsPaths.ai('quests');
}

function windowQuest(): string {
    const q = WsPaths.getWorkspaceQuestId();
    return q && q !== 'default' ? q : '';
}

/** Every quest's products, as QuickPick items (the window quest's first). */
function productItems(): Array<vscode.QuickPickItem & { ref?: string }> {
    const root = questsRoot();
    if (!root) { return []; }
    let quests: string[] = [];
    try { quests = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort(); } catch { return []; }
    const own = windowQuest();
    quests.sort((a, b) => Number(b === own) - Number(a === own));
    return quests.flatMap((quest) => readQuestProducts(root, quest).map((p) => ({
        label: `${p.id}@${quest}`, description: p.name, detail: p.folder, ref: `${p.id}@${quest}`,
    })));
}

/** The versions of a product: the folders under `<product folder>/releases/`, newest name first. */
function releaseVersions(quest: string, product: string): string[] {
    const root = questsRoot();
    const tomRoot = WsPaths.tomRoot;
    if (!root || !tomRoot) { return []; }
    const folder = readQuestProducts(root, quest).find((p) => p.id === product)?.folder;
    if (!folder) { return []; }
    try {
        return fs.readdirSync(path.join(tomRoot, folder, 'releases'), { withFileTypes: true })
            .filter((e) => e.isDirectory()).map((e) => e.name)
            .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    } catch { return []; }
}

function shown(result: SelectionResult): WindowSelectionState | undefined {
    if (!result.ok) { void vscode.window.showWarningMessage(result.error); return undefined; }
    return result.selection;
}

async function pickProduct(selection: WindowSelection): Promise<WindowSelectionState | undefined> {
    const current = selection.getSelection().product?.ref;
    const items = productItems();
    const pick = await vscode.window.showQuickPick(
        [{ label: 'No product', description: 'this window selects none', ref: undefined }, ...items.map((i) => ({ ...i, picked: i.ref === current }))],
        { title: 'The window\'s product', placeHolder: items.length ? `Now: ${current ?? 'none'}` : 'No quest has products yet (PRODUCT MANAGEMENT adds them)' },
    );
    if (!pick) { return undefined; }
    return shown(await selection.selectProduct(pick.ref));
}

async function pickRelease(selection: WindowSelection): Promise<WindowSelectionState | undefined> {
    let product = selection.getSelection().product;
    if (!product) {
        if (!await pickProduct(selection)) { return undefined; }
        product = selection.getSelection().product;
        if (!product) { return selection.getSelection(); }
    }
    const current = selection.getSelection().release?.version;
    const versions = releaseVersions(product.quest, product.product);
    const pick = await vscode.window.showQuickPick(
        [{ label: 'No release', description: `the product ${product.ref} without a release`, version: undefined as string | undefined },
            ...versions.map((v) => ({ label: `${product!.product}@${v}`, description: v === current ? 'selected now' : undefined, version: v as string | undefined }))],
        { title: `The window's release of ${product.ref}`, placeHolder: versions.length ? `Now: ${current ? `${product.product}@${current}` : 'none'}` : 'The product has no releases yet' },
    );
    if (!pick) { return undefined; }
    return shown(await selection.selectRelease(pick.version ? `${product.product}@${pick.version}` : undefined, product.quest));
}

/** Create the window's selection and register its commands (activation). */
export function registerWindowSelection(context: vscode.ExtensionContext): WindowSelection {
    const selection = initWindowSelection({ state: context.workspaceState, questsRoot, windowQuest });
    context.subscriptions.push(
        vscode.commands.registerCommand(SELECT_PRODUCT_COMMAND, async (ref?: unknown) =>
            typeof ref === 'string' ? shown(await selection.selectProduct(ref)) : pickProduct(selection)),
        vscode.commands.registerCommand(SELECT_RELEASE_COMMAND, async (ref?: unknown, quest?: unknown) =>
            typeof ref === 'string' ? shown(await selection.selectRelease(ref, typeof quest === 'string' ? quest : undefined)) : pickRelease(selection)),
    );
    return selection;
}
