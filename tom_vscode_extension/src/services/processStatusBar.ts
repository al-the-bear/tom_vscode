/**
 * The status bar item `tomAi.processFocus` (release_cycles 02b_rcy3): the window's focus process —
 * `$(play) <todo id>: <position text>` coloured by its light (utils/processLight.ts) — then the window's selected
 * product and release (services/windowSelection.ts) when set. A click opens a menu: focus the PROCESS view, select
 * the product, select the release. Hidden when there is no focus and no selection.
 *
 * {@link processStatusBarView} is the pure part (tested); {@link ProcessStatusBar} puts it on the bar.
 */

import * as vscode from 'vscode';

import { PROCESS_LIGHT_LABEL, type ProcessLight } from '../utils/processLight';

export const PROCESS_FOCUS_STATUS_ID = 'tomAi.processFocus';
export const PROCESS_FOCUS_MENU_COMMAND = 'tomAi.processFocus.menu';

/** What the item shows of the focus. */
export interface StatusFocus {
    todoId: string;
    title?: string;
    process: string;
    run: string;
    position: string;
    light: ProcessLight;
    detail?: string;
    pinned?: boolean;
}

/** What the item shows of the selection. */
export interface StatusSelection {
    product?: { product: string; quest: string; name?: string };
    release?: { version: string };
}

/** The theme colour of each light (none for idle: the bar's own colour). */
/* eslint-disable @typescript-eslint/naming-convention -- the light ids are kebab-case keys */
export const LIGHT_THEME_COLOR: Readonly<Record<ProcessLight, string | undefined>> = {
    'needs-you': 'charts.orange',
    error: 'errorForeground',
    running: 'charts.green',
    waiting: 'charts.yellow',
    idle: undefined,
};
/* eslint-enable @typescript-eslint/naming-convention */

export interface StatusBarView {
    text: string;
    tooltip: string;
    /** A theme colour id, when the light has one. */
    color?: string;
}

/** The item's text, tooltip and colour; undefined when it is hidden (no focus, no selection). */
export function processStatusBarView(focus: StatusFocus | undefined, selection: StatusSelection | undefined): StatusBarView | undefined {
    const product = selection?.product;
    if (!focus && !product) { return undefined; }
    const parts: string[] = [];
    const tips: string[] = [];
    if (focus) {
        parts.push(`$(play) ${focus.todoId}: ${focus.position}`);
        tips.push(`Process ${focus.process} on ${focus.todoId}${focus.title ? ` — ${focus.title}` : ''} (lane ${focus.run}${focus.pinned ? ', pinned' : ''}): ${focus.position} · ${PROCESS_LIGHT_LABEL[focus.light]}${focus.detail ? ` — ${focus.detail}` : ''}`);
    }
    if (product) {
        const release = selection?.release ? `@${selection.release.version}` : '';
        parts.push(`$(package) ${product.product}${release}`);
        tips.push(`Product ${product.name || product.product} (${product.product}@${product.quest})${selection?.release ? `, release ${product.product}@${selection.release.version}` : ''}`);
    }
    tips.push('Click: focus the PROCESS view, select the product or the release.');
    const color = focus ? LIGHT_THEME_COLOR[focus.light] : undefined;
    return { text: parts.join('  '), tooltip: tips.join('\n'), ...(color ? { color } : {}) };
}

/** The status bar item. */
export class ProcessStatusBar implements vscode.Disposable {
    private readonly item: vscode.StatusBarItem;

    constructor() {
        this.item = vscode.window.createStatusBarItem(PROCESS_FOCUS_STATUS_ID, vscode.StatusBarAlignment.Left, 90);
        this.item.name = 'Tom AI: process focus';
        this.item.command = PROCESS_FOCUS_MENU_COMMAND;
    }

    /** Show `focus` and `selection` (hidden when there is neither). */
    update(focus: StatusFocus | undefined, selection: StatusSelection | undefined): void {
        const view = processStatusBarView(focus, selection);
        if (!view) { this.item.hide(); return; }
        this.item.text = view.text;
        this.item.tooltip = view.tooltip;
        this.item.color = view.color ? new vscode.ThemeColor(view.color) : undefined;
        this.item.show();
    }

    dispose(): void { this.item.dispose(); }
}
