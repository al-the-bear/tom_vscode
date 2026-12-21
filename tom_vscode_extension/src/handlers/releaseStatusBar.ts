/**
 * The status bar item `tomAi.releasesNeedYou` (release_cycles 10_rcy10), in every window: `$(rocket) 2` when two
 * releases of the workspace's quests have the light `needsYou` (utils/releaseView.ts), hidden at zero. Its tooltip
 * lists them with the first reason of each; a click focuses the RELEASES view. It follows the release-view watcher's
 * event (services/releaseViewWatcher.ts); the setting `tomAi.releases.statusBar` (default on) switches it off.
 *
 * {@link releaseNeedsYouView} is the pure part; {@link ReleaseNeedsYouStatusBar} puts it on the bar with injected
 * sources (tested in `__tests__/releaseStatusBar.test.ts`).
 */

import * as vscode from 'vscode';

import type { ReleaseModel, ReleaseViewAnswer } from '../utils/releaseView';
import { RELEASES_FOCUS_COMMAND } from '../services/releaseSelectionStatusBar';
import { releasesStatusBarSetting } from '../utils/vscodeSettings';

export const RELEASES_NEED_YOU_STATUS_ID = 'tomAi.releasesNeedYou';
export const RELEASES_STATUS_BAR_SETTING = 'tomAi.releases.statusBar';

/** The item's text and tooltip; undefined when no release needs you. */
export function releaseNeedsYouView(view: ReleaseViewAnswer | undefined): { text: string; tooltip: string; releases: string[] } | undefined {
    const needs: ReleaseModel[] = (view?.products ?? []).flatMap((p) => [...p.inWork, ...p.planned, ...p.released]).filter((r) => r.light === 'needsYou');
    if (!needs.length) { return undefined; }
    const lines = needs.map((r) => `${r.ref} (${r.quest})${r.reasons[0] ? ` — ${r.reasons[0]}` : ''}`);
    const head = needs.length === 1 ? '1 release needs you:' : `${needs.length} releases need you:`;
    return { text: `$(rocket) ${needs.length}`, tooltip: [head, ...lines, 'Click: the RELEASES view.'].join('\n'), releases: needs.map((r) => r.ref) };
}

export interface ReleaseNeedsYouSources {
    /** The release view of the workspace's quests; undefined without a Tom root. */
    view(): ReleaseViewAnswer | undefined;
    /** The setting `tomAi.releases.statusBar`. */
    enabled(): boolean;
}

/** The status bar item. */
export class ReleaseNeedsYouStatusBar implements vscode.Disposable {
    private readonly item: vscode.StatusBarItem;

    constructor(private readonly sources: ReleaseNeedsYouSources) {
        // Priority 88: right of the selected product and release (89).
        this.item = vscode.window.createStatusBarItem(RELEASES_NEED_YOU_STATUS_ID, vscode.StatusBarAlignment.Left, 88);
        this.item.name = 'Tom AI: releases that need you';
        this.item.command = RELEASES_FOCUS_COMMAND;
    }

    /** Read the view again and show or hide the item. */
    update(): void {
        let view: ReturnType<typeof releaseNeedsYouView>;
        try { view = this.sources.enabled() ? releaseNeedsYouView(this.sources.view()) : undefined; } catch { view = undefined; }
        if (!view) { this.item.hide(); return; }
        this.item.text = view.text;
        this.item.tooltip = view.tooltip;
        this.item.show();
    }

    dispose(): void {
        this.item.dispose();
    }
}

/** Put the item on the bar and keep it in step with the release view and the setting (activation). */
export function registerReleaseStatusBar(context: vscode.ExtensionContext): void {
    const bar = new ReleaseNeedsYouStatusBar({
        view: () => {
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- the window's modules load on use
            const { liveReleaseViewSources } = require('../tools/releaseViewLive') as typeof import('../tools/releaseViewLive');
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { buildReleaseView } = require('../utils/releaseView') as typeof import('../utils/releaseView');
            const sources = liveReleaseViewSources();
            return sources ? buildReleaseView(sources) : undefined;
        },
        enabled: () => releasesStatusBarSetting((key) => vscode.workspace.getConfiguration('tomAi').get(key)),
    });
    context.subscriptions.push(bar);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { releaseViewWatcher } = require('../services/releaseViewWatcher') as typeof import('../services/releaseViewWatcher');
    const watcher = releaseViewWatcher();
    if (watcher) { context.subscriptions.push(watcher.onDidChange(() => bar.update())); }
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration(RELEASES_STATUS_BAR_SETTING)) { bar.update(); } }));
    bar.update();
}
