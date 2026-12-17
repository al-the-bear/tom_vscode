/**
 * The status bar item `tomAi.releaseSelection` (release_cycles 10_rcy3): the window's selected product and release
 * (services/windowSelection.ts), beside the focus-process item — `$(package) tom_uam · 1.1.0`, the product alone when
 * no release is selected. Its tooltip names `<product>@<quest>` and the release's kind, position and light (the
 * release view, utils/releaseView.ts); a click focuses the RELEASES view. Hidden when the window's quest has no
 * products and nothing is selected; with products and no selection it reads `$(package) no product selected`.
 *
 * {@link releaseSelectionStatusView} is the pure part (tested); {@link ReleaseSelectionStatusBar} puts it on the bar.
 */

import * as vscode from 'vscode';

import { RELEASE_LIGHT_ICON } from '../utils/releasesTreeModel';
import type { ReleaseModel } from '../utils/releaseView';
import type { WindowSelectionState } from './windowSelection';

export const RELEASE_SELECTION_STATUS_ID = 'tomAi.releaseSelection';
/** The RELEASES view's focus command (VS Code adds `<view id>.focus`). */
export const RELEASES_FOCUS_COMMAND = 'tomAi.releases.focus';

export interface ReleaseStatusView {
    text: string;
    tooltip: string;
}

/** The item's text and tooltip; undefined when it is hidden. */
export function releaseSelectionStatusView(selection: WindowSelectionState | undefined, release: ReleaseModel | undefined, questHasProducts: boolean): ReleaseStatusView | undefined {
    const product = selection?.product;
    if (!product) {
        return questHasProducts ? { text: '$(package) no product selected', tooltip: 'No product selected for this window.\nClick: the RELEASES view.' } : undefined;
    }
    const version = selection?.release?.version;
    const tips = [`Product ${product.name || product.product} (${product.product}@${product.quest})`];
    if (version) {
        const kind = typeof release?.prm?.release.kind === 'string' ? release.prm.release.kind : undefined;
        const p = release?.releaseTodo?.process;
        tips.push(`Release ${product.product}@${version}${kind ? ` · ${kind}` : ''}${p ? ` · ${p.completed ? 'completed' : `${p.phase} › ${p.step}`}` : ''}${release ? ` · ${RELEASE_LIGHT_ICON[release.light].label}` : ''}`);
    } else {
        tips.push('No release selected.');
    }
    tips.push('Click: the RELEASES view.');
    return { text: `$(package) ${product.product}${version ? ` · ${version}` : ''}`, tooltip: tips.join('\n') };
}

/** The status bar item. */
export class ReleaseSelectionStatusBar implements vscode.Disposable {
    private readonly item: vscode.StatusBarItem;

    constructor() {
        // Priority 89: just right of the focus-process item (90).
        this.item = vscode.window.createStatusBarItem(RELEASE_SELECTION_STATUS_ID, vscode.StatusBarAlignment.Left, 89);
        this.item.name = 'Tom AI: selected product and release';
        this.item.command = RELEASES_FOCUS_COMMAND;
    }

    update(selection: WindowSelectionState | undefined, release: ReleaseModel | undefined, questHasProducts: boolean): void {
        const view = releaseSelectionStatusView(selection, release, questHasProducts);
        if (!view) { this.item.hide(); return; }
        this.item.text = view.text;
        this.item.tooltip = view.tooltip;
        this.item.show();
    }

    dispose(): void {
        this.item.dispose();
    }
}
