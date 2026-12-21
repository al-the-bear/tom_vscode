/**
 * The WORKSPACE RELEASE MAP page (release_cycles 10_rcy8): `tomAi.showReleaseMap` (`@T: Release Map`, also in the
 * RELEASES view's title menu), one page per window on `media/releaseMap/`, read-only. Its data is
 * utils/releaseMap.ts `buildReleaseMap` over the release view; it is read again on the release-view watcher's event.
 *
 * The page posts:
 *   - `ready` / `refresh`;
 *   - `options` {includePlanned, quest} — the planned releases on or off, the quest filter (the product filter is the
 *     page's own);
 *   - `openNode` {id} — a release's RELEASE EXPLORER (`tomAi.showReleaseExplorer`);
 *   - `openEdge` {id} — its entry: a dependency change, synchronization point or owed replay in the `PRM`'s rendition at
 *     the entry's anchor (the MD Browser; the YAML when there is no rendition), a partner edge's reference todo in the todo
 *     panel (`tomAi.todo.reveal`).
 */

import * as fs from 'fs';
import * as vscode from 'vscode';

import { buildReleaseMap, type MapEdge, type ReleaseMap } from '../utils/releaseMap';
import type { ReleaseViewAnswer } from '../utils/releaseView';

export const RELEASE_MAP_COMMAND = 'tomAi.showReleaseMap';
export const RELEASE_MAP_VIEW_TYPE = 'tomAi.releaseMap';

export interface MapPanel {
    reveal(): void;
    webview: { postMessage(m: unknown): Thenable<boolean> | Promise<boolean>; onDidReceiveMessage(fn: (m: MapMessage) => void): unknown };
    onDidDispose(fn: () => void): unknown;
}

export interface MapMessage { type?: string; id?: string; includePlanned?: boolean; quest?: string }

export interface ReleaseMapDeps {
    view(): ReleaseViewAnswer | undefined;
    createPanel(): MapPanel;
    openExplorer(release: string, quest: string): Promise<void>;
    /** Open a `PRM` rendition (or its YAML) at `anchor`. */
    openEntry(file: string, anchor: string): Promise<void>;
    revealTodo(ref: string): Promise<void>;
}

/** The one page of the window. */
export class ReleaseMapPage {
    private panel?: MapPanel;
    private map?: ReleaseMap;
    private options: { includePlanned: boolean; quest?: string } = { includePlanned: false };

    constructor(private readonly deps: ReleaseMapDeps) {}

    get isOpen(): boolean { return !!this.panel; }

    open(): void {
        if (this.panel) { this.panel.reveal(); this.update(); return; }
        const panel = this.deps.createPanel();
        this.panel = panel;
        panel.webview.onDidReceiveMessage((m) => { void this.handle(m); });
        panel.onDidDispose(() => { this.panel = undefined; this.map = undefined; });
    }

    /** Read the release view again and post the map (the watcher's event, ↻). */
    update(): void {
        if (!this.panel) { return; }
        const view = this.deps.view();
        if (!view) {
            this.map = undefined;
            void this.panel.webview.postMessage({ type: 'empty', text: 'This window has no Tom root or no _ai: there are no releases to map.' });
            return;
        }
        // The quest filter's choices come from the whole map, the shown map from the chosen quest.
        const quests = buildReleaseMap(view, { includePlanned: this.options.includePlanned }).quests;
        this.map = buildReleaseMap(view, { includePlanned: this.options.includePlanned, ...(this.options.quest ? { quest: this.options.quest } : {}) });
        void this.panel.webview.postMessage({ type: 'map', map: this.map, options: this.options, quests });
    }

    async handle(msg: MapMessage): Promise<void> {
        switch (msg?.type) {
            case 'ready':
            case 'refresh':
                this.update();
                return;
            case 'options':
                this.options = { includePlanned: msg.includePlanned === true, ...(msg.quest ? { quest: msg.quest } : {}) };
                this.update();
                return;
            case 'openNode': {
                const node = this.map?.nodes.find((n) => n.id === msg.id);
                if (node && node.kind !== 'quest' && node.version) { await this.deps.openExplorer(node.id, node.quest); }
                return;
            }
            case 'openEdge': {
                const edge = this.map?.edges.find((e) => e.id === msg.id);
                if (edge) { await this.openEdge(edge); }
                return;
            }
        }
    }

    private async openEdge(edge: MapEdge): Promise<void> {
        if (edge.kind === 'partner') {
            if (edge.source.todo) { await this.deps.revealTodo(edge.source.todo); }
            return;
        }
        if (edge.source.prm && edge.source.entry) { await this.deps.openEntry(edge.source.prm, edge.source.entry); }
    }
}

let page: ReleaseMapPage | undefined;

/** The page of this window (tests and the watcher). */
export function releaseMapPage(): ReleaseMapPage | undefined { return page; }

/** Register `tomAi.showReleaseMap` and the refresh on the release-view watcher (activation). */
export function registerReleaseMap(context: vscode.ExtensionContext): void {
    const path = require('path') as typeof import('path');
    const { getExtensionPath } = require('./handler_shared') as typeof import('./handler_shared');
    const { loadWebviewHtml } = require('../utils/webviewLoader') as typeof import('../utils/webviewLoader');
    page = new ReleaseMapPage({
        view: () => {
            const { liveReleaseViewSources } = require('../tools/releaseViewLive') as typeof import('../tools/releaseViewLive');
            const { buildReleaseView } = require('../utils/releaseView') as typeof import('../utils/releaseView');
            const sources = liveReleaseViewSources();
            return sources ? buildReleaseView(sources, { releasedLimit: 'all' }) : undefined;
        },
        createPanel: () => {
            const extPath = getExtensionPath() ?? context.extensionPath;
            const panel = vscode.window.createWebviewPanel(RELEASE_MAP_VIEW_TYPE, 'Release Map', vscode.ViewColumn.Active, {
                enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.file(path.join(extPath, 'media'))],
            });
            panel.webview.html = loadWebviewHtml(panel.webview, 'releaseMap', {});
            return panel as unknown as MapPanel;
        },
        openExplorer: async (release, quest) => { await vscode.commands.executeCommand('tomAi.showReleaseExplorer', { release, quest }); },
        openEntry: async (file, anchor) => {
            const { openMarkdownBrowser } = require('./markdownBrowser-handler') as typeof import('./markdownBrowser-handler');
            if (fs.existsSync(file)) { openMarkdownBrowser(context, file, { anchor }); return; }
            const yaml = file.replace(/\.md$/, '.yaml');
            if (fs.existsSync(yaml)) { await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(yaml)); return; }
            void vscode.window.showInformationMessage(`The release document ${path.basename(file)} is not on this machine.`);
        },
        revealTodo: async (ref) => { await vscode.commands.executeCommand('tomAi.todo.reveal', ref); },
    });
    const { releaseViewWatcher } = require('../services/releaseViewWatcher') as typeof import('../services/releaseViewWatcher');
    const watcher = releaseViewWatcher();
    if (watcher) { context.subscriptions.push(watcher.onDidChange(() => page?.update())); }
    context.subscriptions.push(vscode.commands.registerCommand(RELEASE_MAP_COMMAND, () => page!.open()));
}
